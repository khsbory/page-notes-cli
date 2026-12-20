import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = 'https://example.com/news/1';
const html = `<!DOCTYPE html><html><head><title>시험 기사</title><meta property="og:title" content="시험 기사"><script type="application/ld+json">{"@type":"NewsArticle","headline":"시험 기사"}</script></head><body><article><h1>시험 기사</h1><p>${'본문을 정확히 저장해야 합니다. '.repeat(30)}</p></article></body></html>`;
const template = { schemaVersion:'0.1.0', name:'기사', behavior:'create', vault:'notes', path:'Clips', triggers:['https://example.com/news/'], noteNameFormat:'{{title}}', noteContentFormat:'{{content}}\n원문: {{url}}', properties:[{name:'source',value:'{{url}}',type:'text'}] };

async function fixture(t) {
  const dir = await mkdtemp(join(process.env.TMPDIR || tmpdir(), 'webclip-test-'));
  t.after(() => rm(dir, { recursive:true, force:true }));
  const vault = join(dir,'notes'); await mkdir(vault);
  const { run } = await import('../dist/page-notes.mjs').catch(() => ({}));
  assert.equal(typeof run,'function','CLI run interface is missing');
  const input = join(dir,'inputs'); await mkdir(input);
  async function add(file, data) { const p=join(input,file); await writeFile(p,JSON.stringify(data),'utf8'); return p; }
  function execute(path, flags=[], overrides={}) {
    return run([url,'--templates',path,'--vault',vault,...flags], { fetchPage:async () => ({ html, url }), ...overrides });
  }
  return { dir, input, vault, add, execute };
}

test('standalone template, URL match and exclusive collision numbering', async t => {
  const f=await fixture(t); const p=await f.add('one.json',template);
  const first=await f.execute(p); const second=await f.execute(p);
  assert.equal(first.code,0,first.line); assert.equal(second.code,0,second.line);
  assert.deepEqual(await readdir(join(f.vault,'Clips')),['시험 기사 (2).md','시험 기사.md']);
  assert.match(await readFile(first.path,'utf8'),/본문을 정확히 저장해야 합니다/);
  assert.match(await readFile(second.path,'utf8'),/원문: https:\/\/example.com\/news\/1/);
});

test('settings order and explicit folder selection', async t => {
  const f=await fixture(t);
  const p=await f.add('settings.json',{template_list:['b','a'],template_a:template,template_b:{...template,name:'둘',noteNameFormat:'둘'}});
  assert.match((await f.execute(p)).path,/둘\.md$/);
  await f.add('three.json',{...template,name:'셋',noteNameFormat:'셋',triggers:[]});
  assert.match((await f.execute(f.input,['--template','셋'])).path,/셋\.md$/);
});

test('missing prompt returns body without writing, then saves literal supplied value', async t => {
  const f=await fixture(t); const p=await f.add('prompt.json',{...template,noteNameFormat:'요약',noteContentFormat:'{{"세 줄 요약"}}\n{{content}}'});
  const pending=await f.execute(p); assert.equal(pending.code,3,pending.line);
  const data=JSON.parse(pending.line); assert.equal(data.slots[0].prompt,'세 줄 요약'); assert.match(data.body,/본문을 정확히/);
  assert.deepEqual(await readdir(f.vault),[]);
  assert.equal((await f.execute(p,['--values','{"slot_0":" "}'])).code,3);
  const value='한 줄\n두 줄\n세 줄 {{title}}';
  const stale=await f.execute(p,['--values',JSON.stringify({slot_0:value,_receipt:'old-preview'})]);
  assert.equal(stale.code,3); assert.deepEqual(await readdir(f.vault),[]);
  const saved=await f.execute(p,['--values',JSON.stringify({slot_0:value,_receipt:data.receipt})]);
  assert.equal(saved.code,0,saved.line);
  assert.ok((await readFile(saved.path,'utf8')).includes(value));
});

test('no matching trigger does not fetch; unsafe path never writes', async t => {
  const f=await fixture(t); const p=await f.add('bad.json',{...template,path:'../outside',triggers:[]});
  assert.match((await f.execute(p,[],{fetchPage:()=>assert.fail('unexpected fetch')})).line,/트리거 없음/);
  assert.match((await f.execute(p,['--template','기사'])).line,/저장 경로/);
  assert.deepEqual(await readdir(f.vault),[]);
});

test('login form returns failure and never writes', async t => {
  const f=await fixture(t); const p=await f.add('one.json',template);
  const result=await f.execute(p,[],{fetchPage:async()=>({url,html:'<html><body><main><form><input type="password"></form></main></body></html>'})});
  assert.match(result.line,/로그인 필요/); assert.deepEqual(await readdir(f.vault),[]);
});

test('iframe cleanup preserves fenced code and can be disabled', async t => {
  const f=await fixture(t);
  const code='````html\n<iframe src="example"></iframe>\n\n\n```\n````';
  const content=['<iframe src="top"></iframe>','첫 문단','','<IFRAME title="1 > 0"\n src="middle">대체 내용</iframe >','','둘째 문단','<iframe src="self-closing" />',code].join('\n');
  const p=await f.add('embed.json',{...template,properties:[],noteContentFormat:content});
  const cleaned=await f.execute(p);
  assert.equal(cleaned.code,0,cleaned.line);
  assert.equal(await readFile(cleaned.path,'utf8'),`첫 문단\n\n둘째 문단\n\n${code}`);
  const kept=await f.execute(p,['--keep-iframes']);
  assert.equal(kept.code,0,kept.line);
  assert.equal(await readFile(kept.path,'utf8'),content);
});

test('iframe cleanup respects nested Markdown fences and quote boundaries', async t => {
  const f=await fixture(t);
  const protectedCode=['10. 예제','    ```html','    <iframe src="list"></iframe>','    ```','','```html','> ```','<iframe src="top-level"></iframe>','```','','> ```html','> <iframe src="quote"></iframe>'].join('\n');
  const content=protectedCode+'\n\n<iframe src="outside" />\n\n마지막 문단';
  const p=await f.add('nested.json',{...template,properties:[],noteContentFormat:content});
  const saved=await f.execute(p);
  assert.equal(saved.code,0,saved.line);
  assert.equal(await readFile(saved.path,'utf8'),protectedCode+'\n\n마지막 문단');
});

test('removing the first list item embed does not detach its fenced code', async t => {
  const f=await fixture(t);
  const fence='    ```html\n    <iframe src="literal"></iframe>\n    ```';
  const p=await f.add('list.json',{...template,properties:[],noteContentFormat:'10. <iframe src="real" />\n\n'+fence});
  const saved=await f.execute(p); assert.equal(saved.code,0,saved.line);
  const text=await readFile(saved.path,'utf8');
  assert.equal(text,'10. \n'+fence);
  const { default: MarkdownIt }=await import('markdown-it');
  const types=new MarkdownIt('commonmark').parse(text,{}).map(t=>t.type);
  assert.deepEqual(types,['ordered_list_open','list_item_open','fence','list_item_close','ordered_list_close']);
});

test('built-in template saves title, source, dates and complete extracted body in explicit vault', async t => {
  const f=await fixture(t);
  const {run}=await import('../dist/page-notes.mjs');
  const result=await run([url,'--vault',f.vault],{fetchPage:async()=>({html,url})});
  assert.equal(result.code,0,result.line);
  assert.equal(result.path,join(f.vault,'Web Clips','시험 기사.md'));
  const body=await readFile(result.path,'utf8');
  assert.match(body,/title: "시험 기사"/);
  assert.ok(body.includes(url)); assert.match(body,/created: "\d{4}-\d{2}-\d{2}"/);
  assert.equal(body.match(/본문을 정확히 저장해야 합니다\./g)?.length,30);
});

test('stdout emits Markdown without consulting or creating the output vault', async t => {
  const f=await fixture(t);
  const {run}=await import('../dist/page-notes.mjs');
  const result=await run([url,'--stdout','--vault',join(f.vault,'missing')],{fetchPage:async()=>({html,url})});
  assert.equal(result.code,0,result.line); assert.equal(result.path,undefined);
  assert.match(result.line,/본문을 정확히 저장해야 합니다/); assert.match(result.line,/^---\n/);
  assert.deepEqual(await readdir(f.vault),[]);
});

test('stdout does not require a prompt that only sets the destination folder', async t => {
  const f=await fixture(t);
  const p=await f.add('folder-prompt.json',{...template,path:'{{"폴더 이름"}}'});
  const stdout=await f.execute(p,['--stdout']);
  assert.equal(stdout.code,0,stdout.line);
  assert.match(stdout.line,/본문을 정확히 저장해야 합니다/);
  assert.deepEqual(await readdir(f.vault),[]);
});

const articleParagraphs=[
  '국내 연구진이 차세대 고밀도 소재를 찾기 위해 두 인공지능 모델을 함께 사용했다. 첫 단계에서는 여러 후보 구조를 생성했다.',
  '연구진은 후보 구조의 대칭성을 분석하고 물리 계산을 실시해 소재의 특성을 비교했다. 검증을 마친 후보를 논문에 공개했다.',
  '실제 상용화를 위해서는 합성과 물성 측정이 더 필요하다. 연구팀은 후속 실험으로 계산 결과를 확인할 계획이다.',
];
const shell=(schema,markup)=>`<!doctype html><html><head><title>소재 연구</title><script type="application/ld+json">${JSON.stringify({'@context':'https://schema.org','@type':'NewsArticle',headline:'소재 연구',articleBody:schema})}</script></head><body>${markup}</body></html>`;

test('article paragraphs prefer matching DOM over flattened articleBody', async t => {
  const f=await fixture(t);
  const p=await f.add('paragraphs.json',{...template,properties:[],noteContentFormat:'{{content}}'});
  const raw=shell(articleParagraphs.join(''),`<div class="article"><description><nav><p>공유 메뉴와 기사 소개</p></nav>${articleParagraphs.map(s=>`<p>${s}</p>`).join('<p><br></p>')}</description><nav><p>무관한 메뉴</p></nav></div>`);
  const saved=await f.execute(p,['--stdout'], {fetchPage:async()=>({html:raw,url})});
  assert.equal(saved.code,0,saved.line);
  assert.equal(saved.line,articleParagraphs.join('\n\n'));
});

test('structured articleBody fallback preserves source lines as paragraphs', async t => {
  const f=await fixture(t);
  const p=await f.add('paragraphs.json',{...template,properties:[],noteContentFormat:'{{content}}'});
  const raw=shell(articleParagraphs.join('\r\n'),'<main><div>기사 불러오는 중</div></main>');
  const result=await f.execute(p,['--stdout'], {fetchPage:async()=>({html:raw,url})});
  assert.equal(result.code,0,result.line);
  assert.equal(result.line,articleParagraphs.join('\n\n'));
});

test('paragraph repair skips a flat duplicate before a matching article', async () => {
  const {parseHTML}=await import('linkedom');
  const {restoreArticleParagraphs}=await import('../src/paragraphs.mjs');
  const body=articleParagraphs.join('');
  const expected=articleParagraphs.map(s=>`<p>${s}</p>`).join('\n');
  const {document}=parseHTML(`<html><body><p>${body}</p><article>${expected}</article></body></html>`);
  assert.equal(restoreArticleParagraphs(document,{schemaOrgData:{articleBody:body},content:body}),expected);
});

test('paragraph repair never drops extracted text missing from articleBody', async () => {
  const {parseHTML}=await import('linkedom');
  const {restoreArticleParagraphs}=await import('../src/paragraphs.mjs');
  const content=articleParagraphs.map(s=>`<p>${s}</p>`).join('');
  const {document}=parseHTML(`<html><body><article>${content}</article></body></html>`);
  assert.equal(restoreArticleParagraphs(document,{schemaOrgData:{articleBody:articleParagraphs.slice(0,2).join('')},content}),content);
});

test('paragraph repair preserves existing links and other richer markup', async () => {
  const {parseHTML}=await import('linkedom');
  const {restoreArticleParagraphs}=await import('../src/paragraphs.mjs');
  const linked=articleParagraphs[0].replace('소재','<a href="https://example.com/paper">소재</a>');
  const document=parseHTML(`<html><body><article><p>${linked}</p>${articleParagraphs.slice(1).map(s=>`<p>${s}</p>`).join('')}</article></body></html>`).document;
  const content=`<p>${linked}${articleParagraphs.slice(1).join('')}</p>`;
  assert.equal(restoreArticleParagraphs(document,{schemaOrgData:{articleBody:articleParagraphs.join('')},content}),content);
});

test('Naver desktop post fetches its public mobile permalink without following arbitrary frames', async t => {
  await fixture(t);
  const {run}=await import('../dist/page-notes.mjs');
  const input='https://blog.naver.com/test-blog_2/123456789012?tracking=ignore';
  let actual;
  const result=await run([input,'--stdout'],{fetchPage:async u=>{actual=u;return {html,url:u};}});
  assert.equal(actual,'https://m.blog.naver.com/test-blog_2/123456789012');
  assert.equal(result.code,0,result.line);
  const unrelated='https://example.com/test-blog_2/123456789012';
  await run([unrelated,'--stdout'],{fetchPage:async u=>{actual=u;return {html,url:u};}});
  assert.equal(actual,unrelated);
});

test('Naver rewrite never removes otherwise disallowed credentials or ports', async t => {
  await fixture(t);
  const {run}=await import('../dist/page-notes.mjs');
  for (const input of ['https://viewer@example.com/x/123','https://viewer@blog.naver.com/x/123','https://blog.naver.com:8443/x/123']) {
    const result=await run([input,'--stdout'],{fetchPage:()=>assert.fail('invalid URL must not be fetched'),throwUnexpected:true});
    assert.equal(result.code,1); assert.match(result.line,/인증 정보나 별도 포트/);
  }
});

test('SVG cleanup is independent of iframe cleanup and preserves code blocks and article context', async t => {
  const f=await fixture(t);
  const frame='<iframe src="frame"></iframe>';
  const svg='<svg title="x > y"><svg><path d="M0 0"/></svg><text>vector only</text></svg>';
  const code='```html\n<svg>example</svg>\n```';
  const paragraph='그림 설명입니다.';
  const context='[관련 기사](https://example.com/related)\n\n- [링크 카드](https://example.com/card)';
  const p=await f.add('svg.json',{...template,properties:[],noteContentFormat:[svg,'<svg />',paragraph,frame,context,code].join('\n\n')});
  const normal=await f.execute(p,['--stdout']);
  assert.equal(normal.code,0,normal.line);
  assert.equal(normal.line,[paragraph,context,code].join('\n\n'));
  const keepSvg=await f.execute(p,['--stdout','--keep-svg']);
  assert.equal(keepSvg.line,[svg,'<svg />',paragraph,context,code].join('\n\n'));
  const keepFrame=await f.execute(p,['--stdout','--keep-iframes']);
  assert.equal(keepFrame.line,[paragraph,frame,context,code].join('\n\n'));
});

test('W3C Understanding retains semantic resources and glossary examples', async t => {
  const f=await fixture(t);
  const mainText='Contrast depends on comparing the meaningful boundaries of adjacent components. '.repeat(20);
  const html=`<!doctype html><html><head><title>Example accessibility guideline</title></head><body><main id="main" class="standalone-resource__main"><h1>Example guideline</h1><section id="intent"><h2>Intent</h2><p>${mainText}</p></section><section id="resources"><h2>Related Resources</h2><p>This reference is provided for information only.</p><ul><li><a href="https://example.com/">Example resource</a></li></ul></section><section id="glossary"><h2>Glossary</h2><details><summary>Control</summary><dl><dt>Control</dt><dd><p>A component a person can operate.</p><aside class="example"><p>The last glossary example is a visible part of the original document.</p></aside></dd></dl></details></section></main><footer>Site boilerplate outside the main region.</footer></body></html>`;
  const {run}=await import('../dist/page-notes.mjs');
  const url='https://www.w3.org/WAI/WCAG22/Understanding/example.html';
  const result=await run([url,'--vault',f.vault,'--stdout'],{fetchPage:async()=>({url,html})});
  assert.equal(result.code,0,result.line);
  assert.match(result.line,/This reference is provided for information only\./);
  assert.match(result.line,/The last glossary example is a visible part of the original document\./);
  assert.doesNotMatch(result.line,/Site boilerplate outside/);
});
