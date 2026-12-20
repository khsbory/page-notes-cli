import { lstat, mkdir, open, readFile, readdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { parseHTML } from 'linkedom';
import { parseClipperSettings } from '../.upstream/src/settings.ts';
import { render } from '../.upstream/src/render.ts';
import { matchTemplateByUrl, TemplateMatchFailedError } from '../.upstream/src/match.ts';
import { installPolyfills } from '../.upstream/src/polyfills.ts';
import { fetchPage, UserError, webUrl } from './network.mjs';
import { cleanMarkdownBody } from './markdown.mjs';
import { frameCandidates, frameUrlAllowed, isSubstantial } from './frames.mjs';

export { cleanMarkdownBody };

const defaultVault = process.cwd();
const help = '사용법: node page-notes.mjs URL [--vault 폴더] [--stdout] [--templates 파일 또는 폴더] [--template 이름] [--values JSON 또는 @파일 또는 -] [--keep-iframes] [--keep-svg]';
const builtInTemplate = {
  name:'기본 웹 클립', behavior:'create', path:'Web Clips',
  noteNameFormat:'{{title}}', noteContentFormat:'{{content}}', properties:[
    {name:'title',value:'{{title}}',type:'text'}, {name:'source',value:'{{url}}',type:'text'},
    {name:'published',value:'{{published}}',type:'text'}, {name:'created',value:'{{date|date:"YYYY-MM-DD"}}',type:'text'},
  ],
};
const oneLine = s=>String(s).replace(/[\x00-\x1f\x7f\u2028\u2029]+/g,' ').trim();
const json = s=>JSON.parse(s.replace(/^\uFEFF/,''));
function publicPostUrl(input) {
  // Validate the original before rebuilding a URL, so credentials or ports cannot be erased.
  const url = webUrl(input);
  if (url.hostname !== 'blog.naver.com' || !/^\/[A-Za-z0-9_-]+\/\d{1,20}\/?$/.test(url.pathname)) return input;
  return `https://m.blog.naver.com${url.pathname.replace(/\/$/,'')}`;
}
const read = async p=>{
  const info=await lstat(p); if (!info.isFile() || info.size>8*1024*1024) throw new UserError('일반 JSON 파일만 읽을 수 있습니다(최대 8 MiB).');
  return json(await readFile(p,'utf8'));
};
const isObject = v=>v!==null && typeof v==='object' && !Array.isArray(v);
function isTemplate(v) { return isObject(v)&&typeof v.name==='string'&&typeof v.noteContentFormat==='string'; }
function parseTemplateFile(raw) {
  if (!isObject(raw)) throw new UserError('템플릿 JSON 형식이 아닙니다.');
  if (isTemplate(raw)) return parseClipperSettings({...raw,schemaVersion:raw.schemaVersion??'0.1.0'}).templates;
  const keys=Array.isArray(raw.template_list) ? raw.template_list.map(id=>`template_${id}`) : Object.keys(raw).filter(k=>k!=='template_list'&&k.startsWith('template_'));
  if (!keys.length || !keys.every(k=>Object.hasOwn(raw,k) && isTemplate(raw[k]))) throw new UserError('확장 설정 내보내기에서 유효한 템플릿을 찾지 못했습니다.');
  // Never forward interpreter/provider settings, even if they exist in the export.
  return parseClipperSettings(Object.fromEntries(keys.map(k=>[k,raw[k]]))).templates;
}
function normalize(t) {
  const {name, noteContentFormat, noteNameFormat='{{title}}', path='', properties=[], triggers=[], behavior='create', vault='', context=''}=t;
  if (!name.trim() || typeof noteNameFormat!=='string' || typeof path!=='string' || !Array.isArray(properties) || !Array.isArray(triggers) || triggers.some(x=>typeof x!=='string') || properties.some(p=>!isObject(p)||typeof p.name!=='string'||typeof p.value!=='string'||(p.type!==undefined&&typeof p.type!=='string'))) throw new UserError('템플릿의 제목, 경로, 속성 또는 트리거 형식이 올바르지 않습니다.');
  return {name,noteContentFormat,noteNameFormat,path,properties,triggers,behavior,vault,context};
}
async function load(path) {
  let source;
  try { source=await lstat(path); } catch { throw new UserError('템플릿 파일 또는 폴더를 찾을 수 없습니다.'); }
  try {
    const files=source.isDirectory() ? (await readdir(path,{withFileTypes:true})).filter(f=>f.isFile()&&/\.json$/i.test(f.name)).map(f=>f.name).sort().map(f=>join(path,f)):[path];
    const templates=[];
    for(const file of files) {
      try { templates.push(...parseTemplateFile(await read(file)).map(normalize)); }
      catch(e) { throw new UserError(`템플릿을 읽지 못했습니다: ${oneLine(file)} (${e instanceof UserError?e.message:'JSON 구문 또는 파일 오류'})`); }
    }
    if(!templates.length) throw new UserError('템플릿 폴더에 읽을 JSON 파일이 없습니다.');
    return templates;
  } catch(e) { if(e instanceof UserError) throw e; throw new UserError('템플릿 폴더를 읽지 못했습니다.'); }
}
function selectNamed(templates,name) {
  const matches=templates.filter(t=>t.name===name);
  if(matches.length!==1) throw new UserError(matches.length?'같은 이름의 템플릿이 여러 개입니다. 단건 파일을 지정해 주세요.':`템플릿 이름을 찾지 못했습니다: ${oneLine(name)}`);
  return matches[0];
}
// Match the Clipper's supported quoted expressions, preserving filters and Knap trim markers.
const promptPattern=/\{\{(-?)\s*(?:prompt:\s*)?("(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')\s*((?:\|(?:[^}"']|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')*?)?)\s*(-?)\}\}/g;
const promptStart=/\{\{-?\s*(?:prompt\s*:|["'])/;
function prompts(t) {
  const slots=[];
  // Use an invocation-specific name so neither page metadata nor template variables can collide.
  const prefix=`webclip_${globalThis.crypto.randomUUID().replace(/-/g,'')}_`;
  const rewrite=(text,location)=>{
    const out=text.replace(promptPattern,(_all,left,quoted,filters,right)=>{
      const prompt=quoted.slice(1,-1).replace(/\\(["'\\])/g,'$1');
      const key=`slot_${slots.length}`; const variable=prefix+key;
      slots.push({key,prompt,location,variable});
      return `{{${left}${variable}${filters}${right}}}`;
    });
    if(promptStart.test(out)) throw new UserError('지원하지 않는 프롬프트 변수 형식입니다.');
    if(/\{\{-?\s*(modelProvider|modelId|model|highlights|selection|selectionHtml)\s*(?:\||-?\}\})/.test(out)) throw new UserError('브라우저 선택·하이라이트 또는 모델 설정 변수는 지원하지 않습니다.');
    return out;
  };
  const template={...t,noteNameFormat:rewrite(t.noteNameFormat,'파일 이름'),noteContentFormat:rewrite(t.noteContentFormat,'본문'),properties:t.properties.map(p=>({...p,value:rewrite(p.value,`속성: ${p.name}`)})),path:rewrite(t.path,'폴더')};
  return {template,slots};
}
async function supplied(input, stdin) {
  if(input===undefined) return {};
  try {
    const value=input==='-' ? json(await stdin()) : input.startsWith('@') ? await read(input.slice(1)) : json(input);
    if(!isObject(value)||Object.values(value).some(x=>typeof x!=='string')) throw new Error();
    return value;
  } catch { throw new UserError('--values는 문자열 값으로 구성된 JSON 객체여야 합니다.'); }
}
async function readStdin() { let text=''; process.stdin.setEncoding('utf8'); for await(const chunk of process.stdin){ text+=chunk; if(text.length>1024*1024) throw new Error('stdin limit'); } return text; }
function checkPage({html,url}) {
  const {document}=parseHTML(html);
  const pageTitle=(document.querySelector('title')?.textContent??'').trim();
  if(/^\s*(로그인|sign in|log in|login|authentication required)(?:\s*$|\s*[-|:–])/i.test(pageTitle) || (document.querySelector('form input[type="password"]') && !document.querySelector('article p')) || /\/(login|log-in|sign-in|signin)(?:[/.]|$)/i.test(new URL(url).pathname)) throw new UserError('로그인 필요: 로그인 페이지는 저장하지 않습니다.');
  if(/^(Just a moment|Access Denied|Attention Required|Verify you are human|Request blocked)(?:[\s!.|:]|$)/i.test(pageTitle)) throw new UserError('사이트가 공개 요청을 차단했습니다.');
  if([...document.querySelectorAll('[itemprop="isAccessibleForFree"], meta[property="isAccessibleForFree"]')].some(el=>/^(false|0)$/i.test((el.getAttribute('content')??el.textContent).trim()))) throw new UserError('유료 페이지는 지원하지 않습니다.');
  for(const meta of document.querySelectorAll('script[type="application/ld+json"]')) {
    if(/"isAccessibleForFree"\s*:\s*(?:false\b|"false"|0\b)/i.test(meta.textContent)) throw new UserError('유료 페이지는 지원하지 않습니다.');
  }
  return document;
}
async function previewPage(data) {
  installPolyfills();
  const {clip}=await import('obsidian-clipper/api');
  return clip({html:data.html,url:data.url,template:{properties:[],noteNameFormat:'{{title}}',noteContentFormat:'{{content}}'},documentParser:{parseFromString:s=>parseHTML(s).document}});
}
async function getContentPage(root, fetcher) {
  const doc=checkPage(root);
  const candidates=frameCandidates(doc,root.url);
  const hasText=!!doc.body?.textContent?.trim();
  if(candidates.length) {
    const enough=async data=>{
      try { return isSubstantial(cleanMarkdownBody((await previewPage(data)).content)); }
      catch(e) { if(e.name==='SourceNeedsOverridesError') return false; throw e; }
    };
    if(!hasText||!(await enough(root))) {
      const parent=webUrl(root.url);
      for(const {url:src,sameOriginOnly} of candidates) {
        const allowUrl=url=>frameUrlAllowed(url,parent)&&(!sameOriginOnly||url.origin===parent.origin);
        try {
          const child=await fetcher(src,{allowUrl,timeoutMs:5000});
          if(!allowUrl(webUrl(child.url))) continue;
          checkPage(child);
          if(await enough(child)) return child;
        } catch(e) { if(!(e instanceof UserError)) throw e; }
      }
    }
  }
  if(!hasText) throw new UserError('공개 HTML에서 기사 텍스트를 찾지 못했습니다.');
  return root;
}
const reserved=/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;
function components(path) {
  if(!path) return [];
  const parts=path.split(/[\\/]/);
  if(parts.some(p=>!p||p.startsWith('.')||p!==p.trim()||/[. ]$/.test(p)||/[<>:"|?*\x00-\x1f\x7f]/.test(p)||reserved.test(p))) throw new UserError('저장 경로가 안전한 보관함 상대 경로가 아닙니다.');
  return parts;
}
async function realDir(path) {
  const info=await lstat(path);
  if(!info.isDirectory() || info.isSymbolicLink()) throw new UserError('저장 경로에 일반 폴더가 아닌 항목이 있습니다.');
  const actual=await realpath(path);
  if((process.platform==='win32'?actual.toLowerCase():actual)!==(process.platform==='win32'?path.toLowerCase():path)) throw new UserError('저장 경로의 링크 또는 리디렉션은 허용하지 않습니다.');
}
function safeName(filename) {
  let base=filename.replace(/[\\/:*?"<>|\x00-\x1f\x7f\u2028\u2029]/g,'-').replace(/^[. ]+|[. ]+$/g,'');
  if(reserved.test(base)) base='_'+base;
  while(Buffer.byteLength(base)>220) base=Array.from(base).slice(0,-1).join('');
  return base.replace(/[. ]+$/,'')||'제목 없음';
}
async function save(vault,parts,filename,content) {
  let dir=resolve(vault);
  try {
    await realDir(dir);
    for(const part of parts) {
      dir=join(dir,part);
      try { await mkdir(dir); } catch(e) { if(e.code!=='EEXIST') throw e; }
      await realDir(dir);
    }
    const name=safeName(filename);
    for(let n=1;n<=10000;n++) {
      const path=join(dir,`${name}${n===1?'':` (${n})`}.md`);
      let file;
      // An exclusive create prevents overwrites, including concurrent invocations.
      await realDir(dir);
      try { file=await open(path,'wx'); } catch(e) { if(e.code==='EEXIST') continue; throw e; }
      try { await file.writeFile(content,'utf8'); } finally { await file.close(); }
      return path;
    }
    throw new UserError('같은 이름의 노트가 너무 많습니다.');
  } catch(e) { if(e instanceof UserError) throw e; throw new UserError(`저장 경로에 새 노트를 쓸 수 없습니다${e.code?` (${e.code})`:''}.`); }
}
export async function run(args, options={}) {
  try {
    let parsed;
    try { parsed=parseArgs({args,allowPositionals:true,options:{help:{type:'boolean',short:'h'},templates:{type:'string'},template:{type:'string'},values:{type:'string'},'keep-iframes':{type:'boolean'},'keep-svg':{type:'boolean'},vault:{type:'string'},stdout:{type:'boolean'}}}); }
    catch { throw new UserError(help); }
    const {values:flags,positionals}=parsed;
    if(flags.help && !positionals.length) return {code:0,line:help};
    if(positionals.length!==1) throw new UserError(help);
    const url=webUrl(positionals[0]).href;
    const vault=resolve(flags.vault??defaultVault);
    if(!flags.stdout && (!flags.vault?.trim() && flags.vault!==undefined)) throw new UserError('보관함 경로가 비어 있습니다.');
    if (flags.template!==undefined && flags.templates===undefined) throw new UserError('--template과 함께 --templates를 지정해 주세요.');
    const templates=flags.templates!==undefined ? await load(flags.templates) : null;
    const values=await supplied(flags.values,options.stdin??readStdin);
    const fetcher=options.fetchPage??fetchPage;
    let page;
    const getPage=async()=>{ if(!page) page=await getContentPage(await fetcher(options.naverDesktop===true?url:publicPostUrl(url)),fetcher); return page; };
    const selected=!templates ? normalize(builtInTemplate) : flags.template!==undefined ? selectNamed(templates,flags.template) : (await matchTemplateByUrl({url,settings:{templates},fetchHtml:async()=> (await getPage()).html})).template;
    if(selected.behavior!=='create') throw new UserError('기존 노트를 변경하는 템플릿은 지원하지 않습니다(create만 지원).');
    const {template,slots}=prompts(flags.stdout?{...selected,path:''}:selected);
    if(Object.keys(values).some(k=>k!=='_receipt'&&!slots.some(s=>s.key===k))) throw new UserError('--values에 템플릿에 없는 칸이 있습니다.');
    if(!flags.stdout && !template.path.includes('{{')&&!template.path.includes('{%')) components(template.path);
    const missing=slots.filter(s=>!Object.hasOwn(values,s.key)||!values[s.key].trim());
    const data=await getPage();
    const validateDiagnostics=()=>{
      if(options.renderFailed?.()) throw new UserError('공식 엔진에서 본문 또는 템플릿을 변환하지 못했습니다.');
    };
    if(slots.length) {
      const preview=await previewPage(data);
      validateDiagnostics();
      if(!preview.content.trim()) throw new UserError('공개 HTML에서 기사 본문을 추출하지 못했습니다.');
      const previewBody=cleanMarkdownBody(preview.content,{keepIframes:flags['keep-iframes'],keepSvg:flags['keep-svg']});
      const receipt=createHash('sha256').update(JSON.stringify([data.url,selected,preview.noteName,previewBody,...(flags.stdout?['stdout']:[])])).digest('hex');
      if(missing.length || values._receipt!==receipt) {
        const stale=Object.hasOwn(values,'_receipt')&&values._receipt!==receipt;
        const needed=stale||!missing.length?slots:missing;
        return {code:3,line:JSON.stringify({status:'needs_values',reason:stale?'프롬프트 원문 또는 템플릿 변경':'빈 프롬프트 칸',template:selected.name,url:data.url,receipt,slots:needed.map(({key,prompt,location})=>({key,prompt,location})),body:previewBody})};
      }
    }
    const variableOverrides=Object.fromEntries(slots.map(s=>[s.variable,values[s.key]]));
    const renderNote=template=>render({url:data.url,template,fetchHtml:async()=>data.html,variableOverrides});
    const folder=flags.stdout?'':template.path.includes('{{')||template.path.includes('{%') ? (await renderNote({...template,noteContentFormat:template.path,noteNameFormat:'folder',properties:[]})).content.trim():template.path;
    const parts=components(folder);
    const result=await renderNote(template);
    validateDiagnostics();
    if(result.status!=='rendered') throw new UserError('프롬프트 값이 부족합니다.');
    const content=result.frontmatter+cleanMarkdownBody(result.content,{keepIframes:flags['keep-iframes'],keepSvg:flags['keep-svg']});
    if(!content.trim() || (!templates && !result.content.trim())) throw new UserError('노트가 비어 있습니다.');
    if(flags.stdout) return {code:0,line:content};
    const path=await save(vault,parts,result.filename,content);
    return {code:0,line:`저장: ${path}`,path};
  } catch(e) {
    const message=e instanceof UserError?e.message:e instanceof TemplateMatchFailedError?'트리거 없음: 일치하는 템플릿이 없습니다. --template에 이름을 지정해 주세요.':e.name==='SourceNeedsOverridesError'?'공개 HTML에 본문이 없습니다. 로그인 또는 브라우저 렌더링이 필요할 수 있습니다.':`렌더링하지 못했습니다 (${e.name||'오류'}).`;
    if(options.throwUnexpected&&!(e instanceof UserError)&&!(e instanceof TemplateMatchFailedError)) throw e;
    return {code:1,line:`실패: ${oneLine(message)}`};
  }
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  // Avoid dependency output leaking fetched HTML or corrupting the one-line protocol.
  let failed=false;
  for(const method of ['log','info','warn','error','debug']) console[method]=(...args)=>{
    if(/Error converting HTML|Template compilation errors:/.test(String(args[0]))) failed=true;
  };
  const result=await run(process.argv.slice(2),{renderFailed:()=>failed});
  process.stdout.write(result.line+'\n'); process.exitCode=result.code;
}
