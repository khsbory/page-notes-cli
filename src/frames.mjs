import { webUrl } from './network.mjs';

const MIN_LETTERS=160;
const MAX_CANDIDATES=2;
const widgets=/(?:^|[\s_\W])(?:ads?|advert(?:ising|isement)?|banner|like|share|social|comments?|pixel|analytics|tracking|widget|video|player|captcha)(?=$|[\s_\W])/i;
const adHost=/(?:^|\.)(?:ads|adservice|adserver|doubleclick\.net|googlesyndication\.com|googleadservices\.com|adnxs\.com|taboola\.com|outbrain\.com|facebook\.com|youtube\.com|youtube-nocookie\.com)(?:\.|$)/i;
const primary=/^(?:main[-_ ]?(?:frame|content)|(?:article|body|content)[-_ ]?frame|(?:article|main|primary) content|full text|본문)$/i;
const dimension=(attr,style,name)=>{
  const value=(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*(\\d+(?:\\.\\d+)?)(px|%|vh|vw)?\\s*(?:!important\\s*)?(?=;|$)`,'i').exec(style)?.slice(1,3)) ?? (/^\s*(\d+(?:\.\d+)?)(px|%)?\s*$/i.exec(attr??'')?.slice(1,3));
  return value ? {n:Number(value[0]),unit:(value[1]??'px').toLowerCase()} : null;
};
export function isSubstantial(text) {
  let count=0;
  for(const _ of text.matchAll(/[\p{L}\p{N}]/gu)) if(++count>=MIN_LETTERS) return true;
  return false;
}
export function frameUrlAllowed(url, parent) {
  return !(parent.protocol==='https:'&&url.protocol!=='https:') && !adHost.test(url.hostname) && !widgets.test(url.pathname);
}
export function frameCandidates(document,parent) {
  const base=webUrl(parent);
  const seen=new Set([base.href.split('#')[0]]);
  const candidates=[];
  // Resolve against the fetched page, not an untrusted <base> element.
  for (const frame of document.querySelectorAll('iframe[src]')) {
    if(frame.hasAttribute('srcdoc')||frame.closest('nav, header, footer, aside, template, noscript, [hidden], [aria-hidden="true"]')) continue;
    const style=frame.getAttribute('style')??'';
    if(/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(style)) continue;
    const attrs=['id','name','title','class','aria-label'].map(k=>frame.getAttribute(k)?.trim()??'');
    if(widgets.test(attrs.join(' '))||/좋아요|광고|댓글|공유/.test(attrs.join(' '))) continue;
    const width=dimension(frame.getAttribute('width'),style,'width');
    const height=dimension(frame.getAttribute('height'),style,'height');
    if([width,height].some(d=>d&&(d.unit==='px'?d.n<220:d.n<20))) continue;
    const marked=attrs.some(x=>primary.test(x));
    const inMain=!!frame.closest('main, article, [role="main"]');
    const large=height&&(height.unit==='px'?height.n>=360:height.n>=65)&&width&&(width.unit==='px'?width.n>=350:width.n>=65);
    if(!marked&&!large) continue;
    const src=frame.getAttribute('src')?.trim();
    if(!src||src.startsWith('#')) continue;
    let url; try { url=webUrl(new URL(src,base).href); } catch { continue; }
    url.hash='';
    if(!frameUrlAllowed(url,base)||seen.has(url.href)) continue;
    const sameOriginOnly=!marked&&!inMain;
    if(sameOriginOnly&&url.origin!==base.origin) continue;
    seen.add(url.href);
    candidates.push({url:url.href,sameOriginOnly,rank:(marked?8:0)+(inMain?4:0)+(url.origin===base.origin?2:0)+(large?1:0)});
  }
  return candidates.sort((a,b)=>b.rank-a.rank).slice(0,MAX_CANDIDATES);
}
