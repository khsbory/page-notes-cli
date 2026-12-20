import assert from 'node:assert/strict';
import { test } from 'node:test';
import { run } from '../dist/page-notes.mjs';

const url='https://example.com/top';
const paragraph='The embedded chapter describes how trees, streams, and nearby gardens shape life in a small town. '.repeat(6);
const doc=(body,title='Synthetic page')=>`<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const frame=(path,attrs='')=>`<iframe src="${path}" ${attrs}></iframe>`;
const main=(path)=>frame(path,'id="mainFrame"');
async function execute(pages, opts={}) {
  const calls=[];
  const result=await run([url,'--stdout'],{...opts,fetchPage:async input=>{
    calls.push(input);
    assert.ok(pages.has(input),`Unexpected request: ${input}`);
    return {url:input,html:pages.get(input)};
  }});
  return {result,calls};
}

test('frame fallback fetches a relative content frame, not ads or a 1px frame',async()=>{
  const root=doc(main('https://ads.example.com/collect')+frame('/small','width="1" height="1" id="mainFrame"')+frame('/like','title="좋아요" id="mainFrame"')+main('/chapter'));
  const {calls,result}=await execute(new Map([[url,root],['https://example.com/chapter',doc(`<article><h1>Chapter</h1><p>${paragraph}</p></article>`,'Chapter')]]));
  assert.deepEqual(calls,[url,'https://example.com/chapter']);
  assert.equal(result.code,0,result.line);
  assert.match(result.line,/The embedded chapter describes/);
  assert.match(result.line,/source: .*https:\/\/example\.com\/chapter/);
});

test('frame fallback allows at most two candidates and never follows nested frames',async()=>{
  const root=doc(main('/one')+main('/two')+main('/three'));
  const {calls,result}=await execute(new Map([[url,root],['https://example.com/one',doc(main('/nested'))],['https://example.com/two',doc('<p>Short.</p>')]]));
  assert.deepEqual(calls,[url,'https://example.com/one','https://example.com/two']);
  assert.equal(result.code,1,result.line);
});

test('iframe is not fetched when parent already has substantial text or signals a paywall',async()=>{
  const good=await execute(new Map([[url,doc(`<article><p>${paragraph}</p>${main('/unused')}</article>`)]]));
  assert.deepEqual(good.calls,[url]); assert.equal(good.result.code,0,good.result.line);
  const paid=await execute(new Map([[url,doc('<meta itemprop="isAccessibleForFree" content="false">'+main('/unused'))]]));
  assert.deepEqual(paid.calls,[url]); assert.equal(paid.result.code,1,paid.result.line);
});

test('frame requests use the public-network gate, and redirects are screened',async()=>{
  const {fetchPage}=await import('../src/network.mjs');
  const {frameUrlAllowed}=await import('../src/frames.mjs');
  await assert.rejects(fetchPage('https://127.0.0.1/',{timeoutMs:500}),/사설 또는 예약/);
  const parent=new URL(url);
  assert.equal(frameUrlAllowed(new URL('https://ads.example.com/destination'),parent),false);
  assert.equal(frameUrlAllowed(new URL('http://example.com/destination'),parent),false);
  await assert.rejects(fetchPage('https://example.com/?access_token=sample'),/인증 또는 서명/);
});

test('an unmarked frame outside the main region cannot redirect cross-origin',async()=>{
  const {UserError}=await import('../src/network.mjs');
  const calls=[];
  const result=await run([url,'--stdout'],{fetchPage:async(input,policy)=>{
    calls.push(input);
    if(input===url) return {url,html:doc(frame('/large','width="800" height="600"'))};
    assert.equal(policy.allowUrl(new URL('https://example.com/continued')),true);
    assert.equal(policy.allowUrl(new URL('https://example.org/continued')),false);
    throw new UserError('Redirect not allowed');
  }});
  assert.deepEqual(calls,[url,'https://example.com/large']);
  assert.equal(result.code,1,result.line);
});
