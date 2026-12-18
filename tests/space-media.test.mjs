import test from 'node:test';
import assert from 'node:assert/strict';
import {createThumbnailPool} from '../site/archive/space-media.js';
const photo=()=>new Response(new Blob(['test-thumbnail'],{type:'image/webp'}));
function fixture(options={}){let made=0;const revoked=[];return{pool:createThumbnailPool({createURL:()=>`blob:test-${++made}`,revokeURL:u=>revoked.push(u),sleep:async()=>{},...options}),revoked};}
const tick=()=>new Promise(r=>setImmediate(r));

test('one thumbnail fetch supplies both faces and is reused after camera eviction',async()=>{
  let calls=0;const {pool,revoked}=fixture({fetcher:async(key,options)=>{calls++;assert.equal(options.credentials,'omit');return photo();}});
  const front=pool.acquire('https://media.test/thumb'),back=pool.acquire('https://media.test/thumb');
  assert.equal(await front.promise,await back.promise);assert.equal(calls,1);
  front.release();back.release();const returned=pool.acquire('https://media.test/thumb');
  assert.equal(await returned.promise,'blob:test-1');assert.equal(calls,1);
  returned.release();pool.prune(new Set());assert.deepEqual(revoked,['blob:test-1']);
});

test('transient server/network errors retry at most three times without poisoning the photo',async()=>{
  let calls=0;const delays=[];const {pool}=fixture({sleep:async ms=>delays.push(ms),fetcher:async()=>{calls++;if(calls===1)return new Response('busy',{status:503});if(calls===2)throw new TypeError('network');return photo();}});
  const handle=pool.acquire('https://media.test/transient');assert.equal(await handle.promise,'blob:test-1');assert.equal(calls,3);assert.deepEqual(delays,[600,1800]);handle.release();pool.clear();
});

test('withdrawn URLs do not retry automatically; a deliberate retry can recover a later failure',async()=>{
  let calls=0;const {pool}=fixture({fetcher:async()=>++calls===1?new Response('missing',{status:404}):photo()});
  const first=pool.acquire('https://media.test/gone');await assert.rejects(first.promise);assert.equal(calls,1);first.release();
  const cached=pool.acquire('https://media.test/gone');await assert.rejects(cached.promise);assert.equal(calls,1);cached.release();
  pool.invalidate('https://media.test/gone');const retry=pool.acquire('https://media.test/gone');assert.equal(await retry.promise,'blob:test-1');assert.equal(calls,2);retry.release();pool.clear();
});

test('queued photos no longer visible are skipped; concurrency and cache remain bounded',async()=>{
  const pending=[];let calls=0;const {pool}=fixture({capacity:2,concurrency:1,fetcher:async()=>{calls++;return new Promise(resolve=>pending.push(resolve));}});
  const a=pool.acquire('https://media.test/a'),b=pool.acquire('https://media.test/b');
  const skipped=assert.rejects(b.promise,{name:'AbortError'});b.release();assert.equal(calls,1);
  pending.shift()(photo());await a.promise;await tick();await skipped;assert.equal(calls,1);a.release();
  const c=pool.acquire('https://media.test/c');pending.shift()(photo());await c.promise;await tick();c.release();
  assert.ok(pool.stats().entries<=2);assert.equal(pool.stats().active,0);pool.clear();
});

test('catalogue withdrawal aborts outstanding loads and revokes retained image blobs',async()=>{
  let signal;const {pool,revoked}=fixture({fetcher:async(key,o)=>{if(key.endsWith('/ready'))return photo();signal=o.signal;return new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>reject(new DOMException('Released','AbortError'))));}});
  const a=pool.acquire('https://media.test/ready');await a.promise;const b=pool.acquire('https://media.test/loading');
  const cancelled=assert.rejects(b.promise,{name:'AbortError'});pool.prune(new Set());await cancelled;assert.equal(signal.aborted,true);assert.deepEqual(revoked,['blob:test-1']);assert.equal(pool.stats().entries,0);a.release();b.release();
});

test('a later visit can recover a failed preview after cooldown; invalid image responses stop',async()=>{
  let clock=0,calls=0;const {pool}=fixture({now:()=>clock,fetcher:async()=>++calls===1?new Response('not an image',{headers:{'Content-Type':'text/html'}}):photo()});
  const first=pool.acquire('https://media.test/later');await assert.rejects(first.promise);assert.equal(calls,1);first.release();clock=16000;
  const later=pool.acquire('https://media.test/later');assert.equal(await later.promise,'blob:test-1');assert.equal(calls,2);later.release();pool.clear();
});

test('stalled downloads time out and recover within the same bounded retry budget',async()=>{
  let calls=0;const {pool}=fixture({requestTimeout:5,fetcher:async(key,o)=>{if(++calls>1)return photo();return new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>reject(new DOMException('Timeout','AbortError'))));}});
  const a=pool.acquire('https://media.test/stalled');assert.equal(await a.promise,'blob:test-1');assert.equal(calls,2);a.release();pool.clear();
});
