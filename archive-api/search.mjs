import config from './search-config.json' with {type:'json'};
const API='https://openrouter.ai/api/v1', DAY=86400, RATE=0.45, RESERVE=3687;
let indexCache=null, providerCache=null;
export class SearchError extends Error {constructor(message,status=503,retry=0){super(message);this.status=status;this.retry=retry;}}
const need=(value,message='Description search is temporarily unavailable.')=>{if(!value)throw new SearchError(message);};
const at=async(stage,run)=>{try{return await run();}catch(error){error.searchStage??=stage;throw error;}};
export const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',typeof bytes==='string'?new TextEncoder().encode(bytes):bytes)),x=>x.toString(16).padStart(2,'0')).join('');
export function normalized(values,size=768){
 need((Array.isArray(values)||values instanceof Float32Array)&&values.length>=size);
 let sum=0;for(let i=0;i<values.length;i++)need(typeof values[i]==='number'&&Number.isFinite(values[i]));
 for(let i=0;i<size;i++)sum+=values[i]*values[i];need(sum>1e-20&&Number.isFinite(sum));
 const norm=Math.sqrt(sum);return Array.from(values.slice(0,size),v=>v/norm);
}
export function cleanQuery(value){
 if(typeof value!=='string')throw new SearchError('Enter a description.',400);
 const q=value.normalize('NFC').trim().replace(/\s+/gu,' ');
 if(!q||[...q].length>200||new TextEncoder().encode(q).length>600||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(q))throw new SearchError('Use a description of 1 to 200 characters.',400);
 return q;
}
async function boundedJSON(response,maximum=120000){
 need(response.ok);const reader=response.body.getReader(),chunks=[];let size=0;
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;need(size<=maximum);chunks.push(value);}}
 finally{await reader.cancel().catch(()=>{});}
 const bytes=new Uint8Array(size);let offset=0;for(const value of chunks){bytes.set(value,offset);offset+=value.length;}
 return JSON.parse(new TextDecoder().decode(bytes));
}
async function providerReady(key,fetcher,now){
 const keyHash=await sha(key);if(providerCache?.key===keyHash&&providerCache.until>now)return;
 const get=path=>at(path==='/key'?'key-check':'price-check',()=>fetcher(API+path,{headers:{Authorization:'Bearer '+key,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)}).then(r=>boundedJSON(r)));
 const info=(await get('/key')).data;
 need(info?.limit!==null&&Number(info?.limit)>0&&Number(info.limit)<=0.10&&!info.limit_reset&&!info.is_management_key&&Number(info.limit_remaining)>0,'Description search is unavailable. Filename search still works.');
 const endpoints=(await get('/models/google/gemini-embedding-2/endpoints')).data?.endpoints?.filter(x=>x.tag?.startsWith('google-vertex/'));
 need(endpoints?.length&&endpoints.every(x=>Number(x.pricing.prompt)>=0&&Number(x.pricing.prompt)<=0.00000045&&Number(x.pricing.completion||0)===0));
 providerCache={key:keyHash,until:now+300};
}
export function validateIndex(manifest,buffer,publication,options=config,verifyRows=true){
 need(manifest.schemaVersion===1&&manifest.contractId===options.contractId&&manifest.contract?.model===options.model&&manifest.contract?.dimensions===3072&&manifest.contract?.searchDimensions===768&&manifest.contract?.queryPrefix===options.queryPrefix&&manifest.encoding==='IEEE754-float32-little-endian-row-major');
 need(Array.isArray(manifest.rows)&&manifest.rows.length===manifest.uniqueImageCount&&manifest.rows.length<=10000&&buffer.byteLength===manifest.rows.length*768*4);
 need(manifest.files?.some(f=>f.key===options.matrixKey&&f.sha256===options.matrixSha256&&f.bytes===buffer.byteLength&&f.dimensions===768));
 const matrix=new Float32Array(buffer),seen=new Set(),active=[];
 for(let row=0;row<manifest.rows.length;row++){
  const item=manifest.rows[row];need(item.row===row&&/^[a-f0-9]{64}$/.test(item.inputPreviewSha256)&&Array.isArray(item.assetIds)&&item.assetIds.length>0);
  const ids=[];
  for(const id of item.assetIds){need(!seen.has(id));seen.add(id);const asset=publication.assetsById.get(id);if(!asset)continue;need(asset.media.large.sha256===item.inputPreviewSha256);ids.push(id);}
  if(!ids.length)continue;
  // A typed Float32 row can contain only numbers. A non-finite entry also
  // makes its squared norm non-finite, so one norm check covers the whole row.
  if(verifyRows){let norm=0;for(let i=0;i<768;i++){const value=matrix[row*768+i];norm+=value*value;}need(Math.abs(norm-1)<0.00002);}
  active.push({offset:row*768,ids});
 }
 need(active.reduce((sum,row)=>sum+row.ids.length,0)===publication.assets.length&&publication.assets.every(asset=>seen.has(asset.id)));
 return {matrix,active};
}
async function indexFor(env,publication){
 const cacheKey=config.manifestSha256+':'+publication.revision;if(indexCache?.key===cacheKey)return indexCache.promise;
 const promise=(async()=>{
  const object=await env.PRIVATE_BUCKET.get(config.manifestKey);need(object&&object.size>0&&object.size<=500000);
  const bytes=await object.arrayBuffer();need(await sha(bytes)===config.manifestSha256);const manifest=JSON.parse(new TextDecoder().decode(bytes));
  const data=await env.PRIVATE_BUCKET.get(config.matrixKey);need(data&&data.size<=768*4*10000);
  const matrix=await data.arrayBuffer();need(await sha(matrix)===config.matrixSha256);
  // The golden matrix hash pins the exact rows already validated during backup
  // and deployment. Avoid repeating a full Float32 scan on each cold isolate.
  return validateIndex(manifest,matrix,publication,config,false);
 })();indexCache={key:cacheKey,promise};
 try{return await promise;}catch(error){if(indexCache?.promise===promise)indexCache=null;throw error;}
}
export function rank(index,vector,publication){
 const query=normalized(vector),results=[];
 for(const row of index.active){let score=0;for(let i=0;i<768;i++)score+=query[i]*index.matrix[row.offset+i];for(const id of row.ids)if(publication.assetsById.has(id))results.push({id,score:Math.round(score*1000000)/1000000});}
 return results.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
}
async function clientHash(key,ip){
 const secret=await crypto.subtle.importKey('raw',new TextEncoder().encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=await crypto.subtle.sign('HMAC',secret,new TextEncoder().encode(ip));return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
}
export async function paidQuery(db,key,query,ip,{fetcher=fetch,now=Math.floor(Date.now()/1000),beforeCall=async()=>{}}={}){
 const queryKey=await sha(config.contractId+'\n'+config.queryPrefix+query);
 const cached=await db.prepare('SELECT vector_json FROM archive_search_cache WHERE query_key=? AND expires_at>?').bind(queryKey,now).first();
 if(cached)return {vector:normalized(JSON.parse(cached.vector_json)),cached:true};
 key=typeof key==='string'?key.trim():key;
 need(typeof key==='string'&&/^sk-or-v1-[A-Za-z0-9_-]{20,220}$/.test(key),'Description search is unavailable. Filename search still works.');
 need(typeof ip==='string'&&ip.length>0&&ip.length<=64);
 const client=await clientHash(key,ip),hour=Math.floor(now/3600)*3600,day=Math.floor(now/DAY)*DAY;
 const rates=await db.batch([
  db.prepare('INSERT INTO archive_search_limits(scope,window_start) VALUES(?,?) ON CONFLICT(scope,window_start) DO UPDATE SET count=count+1 RETURNING count').bind('ip:'+client,hour),
  db.prepare('INSERT INTO archive_search_limits(scope,window_start) VALUES(?,?) ON CONFLICT(scope,window_start) DO UPDATE SET count=count+1 RETURNING count').bind('daily',day)
 ]);
 if(rates[0].results[0].count>10||rates[1].results[0].count>50)throw new SearchError('Description search limit reached. Filename search still works.',429,3600);
 const token=crypto.randomUUID();
 const claimed=await db.prepare("INSERT INTO archive_search_jobs(query_key,token,status,started_at,lease_until) VALUES(?,?,'claimed',?,?) ON CONFLICT(query_key) DO UPDATE SET token=excluded.token,status='claimed',started_at=excluded.started_at,lease_until=excluded.lease_until,charge_microusd=NULL WHERE archive_search_jobs.lease_until<=? RETURNING token").bind(queryKey,token,now,now+3600,now).first();
 if(!claimed)throw new SearchError('This description is still being processed. Try again shortly.',503,5);
 let reserved=false;
 try{
  await at('provider-preflight',()=>providerReady(key,fetcher,now));
  // D1's meta.changes includes trigger writes. Validate the returned job token
  // instead of treating its total row count as a single-row update count.
  await at('budget-reserve',async()=>{const reservation=await db.prepare("UPDATE archive_search_jobs SET status='reserved' WHERE query_key=? AND token=? AND status='claimed' RETURNING token").bind(queryKey,token).first();need(reservation?.token===token);});reserved=true;
  await beforeCall();
  const response=await fetcher(API+'/embeddings',{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),headers:{Authorization:'Bearer '+key,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({model:config.model,input:config.queryPrefix+query,encoding_format:'float',provider:{order:['google-vertex'],allow_fallbacks:false,data_collection:'deny'}})});
  const result=await boundedJSON(response);need([config.model,'gemini-embedding-2'].includes(result.model)&&result.data?.length===1&&result.data[0].embedding?.length===3072);
  const vector=normalized(result.data[0].embedding),tokens=result.usage?.prompt_tokens??result.usage?.total_tokens;
  need(Number.isSafeInteger(tokens)&&tokens>=0&&tokens<=8192);const rateCharge=Math.ceil(tokens*RATE),cost=result.usage?.cost;
  need(cost===undefined||(typeof cost==='number'&&Number.isFinite(cost)&&cost>=0&&cost<=RESERVE/1000000));
  const charge=Math.max(rateCharge,cost===undefined?0:Math.ceil(cost*1000000));need(charge<=RESERVE);
  await db.batch([
   db.prepare('INSERT INTO archive_search_cache(query_key,vector_json,expires_at) VALUES(?,?,?) ON CONFLICT(query_key) DO UPDATE SET vector_json=excluded.vector_json,expires_at=excluded.expires_at').bind(queryKey,JSON.stringify(vector),now+30*DAY),
   db.prepare("UPDATE archive_search_jobs SET status='done',charge_microusd=? WHERE query_key=? AND token=? AND status='reserved'").bind(charge,queryKey,token),
   db.prepare('DELETE FROM archive_search_limits WHERE window_start<?').bind(now-2*DAY),db.prepare('DELETE FROM archive_search_cache WHERE expires_at<?').bind(now)
  ]);
  return {vector,cached:false};
 }catch(error){
  // Only a claimed job is known not to have reached a paid request. An already
  // reserved job retains both its budget and lease even after uncertain failure.
  await db.prepare("UPDATE archive_search_jobs SET lease_until=CASE WHEN status='claimed' THEN ? ELSE lease_until END,status='failed' WHERE query_key=? AND token=? AND status IN ('claimed','reserved')").bind(now,queryKey,token).run().catch(()=>{});
  if(String(error.message).includes('SEARCH_BUDGET_EXHAUSTED'))throw new SearchError('Description search allowance reached. Filename search still works.',429);
  if(error instanceof SearchError)throw error;
  throw Object.assign(new SearchError(reserved?'Description search failed. Filename search still works.':'Description search is unavailable. Filename search still works.'),{searchStage:error.searchStage||'paid-query'});
 }
}
export async function semanticSearch(request,env,publication){
 if(request.headers.get('Content-Type')?.split(';')[0]!=='application/json')throw new SearchError('JSON required.',415);
 if(!['https://vasilisab.github.io','http://localhost:5173'].includes(request.headers.get('Origin')))throw new SearchError('Origin not allowed.',403);
 if(Number(request.headers.get('Content-Length')||0)>2000)throw new SearchError('Description is too long.',413);
 const reader=request.body?.getReader();if(!reader)throw new SearchError('Description required.',400);let size=0;const chunks=[];
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>2000)throw new SearchError('Description is too long.',413);chunks.push(value);}}
 finally{await reader.cancel().catch(()=>{});}
 const bytes=new Uint8Array(size);let offset=0;for(const value of chunks){bytes.set(value,offset);offset+=value.length;}
 let payload;try{payload=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new SearchError('Invalid JSON.',400);}
 const query=cleanQuery(payload.q),index=await at('index-load',()=>indexFor(env,publication));
 const result=await paidQuery(env.ARCHIVE_DB,env.OPENROUTER_SEARCH_KEY,query,request.headers.get('CF-Connecting-IP'));
 return {revision:publication.revision,results:rank(index,result.vector,publication),cached:result.cached};
}
