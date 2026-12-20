import { request as https } from 'node:https';
import { request as http } from 'node:http';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

const MAX = 8 * 1024 * 1024;
export class UserError extends Error {}
export function webUrl(text) {
  let url;
  try { url = new URL(text); } catch { throw new UserError('유효한 웹 주소가 아닙니다.'); }
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.port) throw new UserError('인증 정보나 별도 포트가 없는 공개 HTTP(S) 주소만 지원합니다.');
  if ([...url.searchParams.keys()].some(key=>/^(?:access[_-]?token|id[_-]?token|refresh[_-]?token|auth[_-]?token|token|signature|sig|api[_-]?key|password|x-amz-signature|x-goog-signature)$/i.test(key))) throw new UserError('인증 또는 서명 매개변수가 있는 주소는 지원하지 않습니다.');
  return url;
}
function publicAddress(address) {
  try {
    const ip=ipaddr.process(address);
    if(ip.range()!=='unicast') return false;
    const [a,b,c]=ip.toByteArray();
    if(ip.kind()==='ipv6') return a>=0x20 && a<=0x3f && !(a===0x20&&b===0x01&&c<2) && !(a===0x3f&&b===0xff);
    return !(a===192&&b===0&&c===0) && !(a===192&&b===88&&c===99);
  } catch { return false; }
}
async function lookupPublic(url, signal) {
  const host = url.hostname.replace(/^\[|\]$/g,'');
  if (host === 'localhost' || (!host.includes('.') && !isIP(host)) || /\.(localhost|local|internal|ts\.net)\.?$/i.test(host)) throw new UserError('공개 웹 주소만 지원합니다.');
  const records = isIP(host) ? [{address:host,family:isIP(host)}] : await Promise.race([
    lookup(host,{all:true}), new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})),
  ]);
  if (!records.length || records.some(x=>!publicAddress(x.address))) throw new UserError('사설 또는 예약 주소는 열지 않습니다.');
  return records;
}
function get(url, records, signal) {
  return new Promise((resolve,reject)=>{
    const req = (url.protocol === 'https:' ? https : http)(url, {
      signal, agent:false, autoSelectFamily:false, headers:{'User-Agent':'Mozilla/5.0 (Web Clip Agent)','Accept':'text/html, application/xhtml+xml','Accept-Encoding':'identity'},
      lookup:(_host,opts,cb)=>opts.all?cb(null,records):cb(null,records[0].address,records[0].family),
    }, res=>{
      const status=res.statusCode, headers=res.headers;
      if (status!==200) { res.destroy(); resolve({status,headers}); return; }
      if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(headers['content-type']||'')) { res.destroy(); reject(new UserError('HTML 웹페이지가 아닙니다.')); return; }
      if (headers['content-encoding'] && headers['content-encoding']!=='identity') { res.destroy(); reject(new UserError('지원하지 않는 웹 응답 압축 형식입니다.')); return; }
      if (Number(headers['content-length'])>MAX) { res.destroy(); reject(new UserError('웹페이지가 너무 큽니다.')); return; }
      let size=0; const chunks=[];
      res.on('data',chunk=>{ size+=chunk.length; if(size>MAX){reject(new UserError('웹페이지가 너무 큽니다.')); res.destroy();} else chunks.push(chunk); });
      res.on('end',()=>resolve({status,headers,body:Buffer.concat(chunks)}));
      res.on('error',reject); res.on('aborted',()=>reject(new UserError('웹 응답이 도중에 끊겼습니다.')));
    });
    req.on('error',reject); req.end();
  });
}
export async function fetchPage(input, options={}) {
  let url=webUrl(input); const signal=AbortSignal.timeout(options.timeoutMs??20000);
  try {
    for (let hop=0; hop<6; hop++) {
      url.hash='';
      if (options.allowUrl && !options.allowUrl(url)) throw new UserError('본문 프레임으로 허용되지 않은 주소입니다.');
      if (/\/(?:login|log-in|sign-in|signin|auth)(?:[/.]|$)/i.test(url.pathname)) throw new UserError('로그인 필요: 로그인 페이지는 저장하지 않습니다.');
      const res=await get(url,await lookupPublic(url,signal),signal);
      if ([301,302,303,307,308].includes(res.status) && res.headers.location) {
        const next=webUrl(new URL(res.headers.location,url).href);
        if(url.protocol==='https:'&&next.protocol!=='https:') throw new UserError('암호화되지 않은 주소로의 이동은 지원하지 않습니다.');
        url=next; continue;
      }
      if ([401,407].includes(res.status)) throw new UserError(`로그인 필요: HTTP ${res.status}.`);
      if (res.status!==200) throw new UserError(`공개 페이지 요청 실패: HTTP ${res.status}.`);
      const bytes=res.body;
      const header=/charset\s*=\s*["']?([\w-]+)/i.exec(res.headers['content-type'])?.[1];
      const meta=/<meta\b[^>]*\bcharset\s*=\s*["']?([\w-]+)/i.exec(bytes.subarray(0,8192).toString('latin1'))?.[1];
      let html; try { html=new TextDecoder(header||meta||'utf-8').decode(bytes); } catch { throw new UserError('웹페이지 문자 인코딩을 읽을 수 없습니다.'); }
      return {html,url:url.href};
    }
    throw new UserError('주소 이동이 너무 많습니다.');
  } catch(e) {
    if(e instanceof UserError) throw e;
    throw new UserError(signal.aborted?'웹페이지 요청 시간이 초과됐습니다.':`웹페이지에 연결하지 못했습니다${/^[A-Z0-9_]+$/.test(e.code||'')?` (${e.code})`:''}.`);
  }
}
