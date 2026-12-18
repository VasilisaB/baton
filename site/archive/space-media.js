// Bounded, page-local thumbnail cache. One fetched blob serves both card faces.
// Every fetch still goes through the protected media API; withdrawals prune blobs.
export function createThumbnailPool({fetcher=fetch,createURL=URL.createObjectURL,revokeURL=URL.revokeObjectURL,capacity=128,concurrency=4,requestTimeout=15000,sleep=ms=>new Promise(r=>setTimeout(r,ms)),now=Date.now}={}) {
  const entries=new Map(),queue=[];
  let active=0,clock=0;
  function remove(e) {
    entries.delete(e.key);e.removed=true;e.controller?.abort();if(!e.url)e.reject?.(new DOMException('Released','AbortError'));
    if(e.url)revokeURL(e.url);
  }
  function trim() {
    const spare=[...entries.values()].filter(e=>!e.refs&&!e.running).sort((a,b)=>a.used-b.used);
    while(entries.size>capacity&&spare.length)remove(spare.shift());
  }
  async function load(e) {
    for(let attempt=0;attempt<3;attempt++) {
      if(e.removed)throw new DOMException('Released','AbortError');
      const controller=new AbortController(),abort=()=>controller.abort();let timedOut=false;
      e.controller.signal.addEventListener('abort',abort,{once:true});
      const timeout=setTimeout(()=>{timedOut=true;controller.abort();},requestTimeout);
      try {
        const response=await fetcher(e.key,{credentials:'omit',signal:controller.signal});
        if(!response.ok) {
          const error=Object.assign(new Error('Thumbnail unavailable'),{retry:[408,425,429].includes(response.status)||response.status>=500});
          const seconds=Number(response.headers.get('Retry-After'));
          error.delay=Number.isFinite(seconds)&&seconds>0?Math.min(seconds*1000,10000):0;
          await response.body?.cancel();throw error;
        }
        const blob=await response.blob();
        if(!blob.type.startsWith('image/')||!blob.size||blob.size>524288)throw Object.assign(new Error('Invalid thumbnail'),{retry:false});
        if(e.removed)throw new DOMException('Released','AbortError');
        e.url=createURL(blob);return e.url;
      } catch(error) {
        clearTimeout(timeout);
        if(timedOut)error=Object.assign(new Error('Thumbnail timed out'),{retry:true});
        if(e.removed||error.name==='AbortError'||error.retry===false||attempt===2)throw error;
        await sleep(error.delay||[600,1800][attempt]);
      } finally {clearTimeout(timeout);e.controller.signal.removeEventListener('abort',abort);}
    }
  }
  function pump() {
    while(active<concurrency&&queue.length) {
      const e=queue.shift();
      if(e.removed)continue;
      if(!e.refs){remove(e);e.reject(new DOMException('Released','AbortError'));continue;}
      active++;e.running=true;e.controller=new AbortController();
      load(e).then(url=>{e.error=null;e.resolve(url);},error=>{e.error=error;e.retryAt=now()+15000;e.reject(error);}).finally(()=>{active--;e.running=false;trim();pump();});
    }
  }
  function schedule(e) {
    e.error=null;e.promise=new Promise((resolve,reject)=>{e.resolve=resolve;e.reject=reject;});queue.push(e);
  }
  function acquire(key,{retry=false}={}) {
    let e=entries.get(key);
    if(!e){e={key,refs:0,used:++clock};entries.set(key,e);schedule(e);}
    else if(e.error&&(retry||now()>=e.retryAt))schedule(e);
    e.refs++;e.used=++clock;let released=false;pump();trim();
    return {promise:e.promise,release(){if(released)return;released=true;e.refs--;e.used=++clock;trim();}};
  }
  function prune(allowed){for(const e of entries.values())if(!allowed.has(e.key))remove(e);}
  return {acquire,prune,invalidate(key){const e=entries.get(key);if(e)remove(e);},clear(){prune(new Set());},stats:()=>({entries:entries.size,active})};
}
