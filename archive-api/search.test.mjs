import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {paidQuery,normalized,cleanQuery,validateIndex,rank,SearchError} from './search.mjs';
import config from './search-config.json' with {type:'json'};
function database(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('./search-schema.sql',import.meta.url),'utf8'));
 const db={sqlite,prepare(sql){const stmt=sqlite.prepare(sql);return {bind(...values){return {async first(){return stmt.get(...values)||null;},async run(){const before=sqlite.prepare('SELECT total_changes() AS n').get().n;stmt.run(...values);return {success:true,meta:{changes:sqlite.prepare('SELECT total_changes() AS n').get().n-before}};},_all(){return {success:true,results:stmt.columns().length?stmt.all(...values):(stmt.run(...values),[])};}};}};},async batch(statements){sqlite.exec('BEGIN');try{const results=statements.map(x=>x._all());sqlite.exec('COMMIT');return results;}catch(error){sqlite.exec('ROLLBACK');throw error;}}};
 return db;
}
const vector=[1,...Array(3071).fill(0)];
let keyCount=0;
function provider({fail=false,expensive=false}={}){
 const calls=[];const key='sk-or-v1-'+String(++keyCount).padStart(24,'0');
 const fetcher=async(url,options)=>{
  if(url.endsWith('/key'))return Response.json({data:{limit:0.1,limit_remaining:0.1,limit_reset:null,is_management_key:false}});
  if(url.endsWith('/endpoints'))return Response.json({data:{endpoints:[{tag:'google-vertex/global',pricing:{prompt:expensive?'0.01':'0.00000045',completion:'0'}}]}});
  calls.push(JSON.parse(options.body));if(fail)throw Error('Disconnected');
  return Response.json({model:'gemini-embedding-2',data:[{embedding:vector}],usage:{prompt_tokens:20,cost:0.000004}});
 };
 return {key,fetcher,calls};
}
const allowance=db=>db.sqlite.prepare("SELECT spent_microusd FROM archive_search_budget WHERE scope='public-search-v1'").get().spent_microusd;
test('queries have strict Unicode and byte limits, vectors reject invalid values',()=>{
 assert.equal(cleanQuery('  Menschen\n am Meer '),'Menschen am Meer');
 for(const q of ['',null,'a'.repeat(201),'x\x00y'])assert.throws(()=>cleanQuery(q),SearchError);
 assert.equal(normalized([3,4,...Array(766).fill(0)])[0],0.6);
 for(const v of [Array(768).fill(0),[NaN,...Array(767).fill(0)],[true,...Array(767).fill(0)]])assert.throws(()=>normalized(v));
});
test('one paid query is cached, uses the fixed model/provider and settles conservatively',async()=>{
 const db=database(),p=provider();
 const first=await paidQuery(db,p.key,'coffee','127.0.0.1',{fetcher:p.fetcher,now:10000});
 const second=await paidQuery(db,p.key,'coffee','127.0.0.1',{fetcher:p.fetcher,now:10001});
 assert(!first.cached);assert(second.cached);assert.equal(p.calls.length,1);assert.equal(allowance(db),9);
 assert.equal(p.calls[0].model,'google/gemini-embedding-2');assert.equal(p.calls[0].input,'task: search result | query: coffee');
 assert.deepEqual(p.calls[0].provider,{order:['google-vertex'],allow_fallbacks:false,data_collection:'deny'});
 assert(!JSON.stringify(db.sqlite.prepare('SELECT * FROM archive_search_cache').all()).includes('coffee'));
 db.sqlite.close();
});
test('concurrent duplicate requests make at most one paid model call',async()=>{
 const db=database(),p=provider();const results=await Promise.allSettled(Array.from({length:5},()=>paidQuery(db,p.key,'same query','127.0.0.1',{fetcher:p.fetcher,now:20000})));
 assert.equal(p.calls.length,1);assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(allowance(db),9);db.sqlite.close();
});
test('copied credential whitespace is removed before validation and provider requests',async()=>{
 const db=database(),p=provider();
 const fetcher=(url,options)=>{assert.equal(options.headers.Authorization,'Bearer '+p.key);return p.fetcher(url,options);};
 await paidQuery(db,' \n'+p.key+'\n','trimmed secret','ip',{fetcher,now:21000});
 assert.equal(p.calls.length,1);assert.equal(allowance(db),9);db.sqlite.close();
});
test('concurrent uncertain requests cannot exceed the hard global spending allowance',async()=>{
 const db=database(),p=provider({fail:true});
 db.sqlite.prepare("UPDATE archive_search_budget SET spent_microusd=95000").run();
 const jobs=Array.from({length:6},(_,i)=>paidQuery(db,p.key,'query '+i,'ip'+i,{fetcher:p.fetcher,now:30000}));
 await Promise.allSettled(jobs);assert.equal(p.calls.length,1);assert.equal(allowance(db),98687);
 await assert.rejects(paidQuery(db,p.key,'query 0','ip0',{fetcher:p.fetcher,now:30001}));assert.equal(p.calls.length,1);db.sqlite.close();
});
test('provider failures keep their reservation; an expensive provider never receives a model call',async()=>{
 const db=database(),p=provider({fail:true});await assert.rejects(paidQuery(db,p.key,'failed','127.0.0.1',{fetcher:p.fetcher,now:40000}));assert.equal(allowance(db),3687);
 const bad=provider({expensive:true});await assert.rejects(paidQuery(db,bad.key,'expensive','127.0.0.2',{fetcher:bad.fetcher,now:40000}));assert.equal(bad.calls.length,0);assert.equal(allowance(db),3687);db.sqlite.close();
});
test('a failed read-only preflight releases the query lease without a paid request',async()=>{
 const db=database(),p=provider();
 const failed=async()=>{throw Error('preflight network failure');};
 await assert.rejects(paidQuery(db,p.key,'recoverable query','ip',{fetcher:failed,now:41000}),error=>error.searchStage==='key-check');
 assert.equal(allowance(db),0);assert.equal(p.calls.length,0);
 const result=await paidQuery(db,p.key,'recoverable query','ip',{fetcher:p.fetcher,now:41001});
 assert(!result.cached);assert.equal(p.calls.length,1);db.sqlite.close();
});
test('redeployment recovers historical unpaid leases while preserving uncertain paid leases',async()=>{
 const db=database(),p=provider();
 await assert.rejects(paidQuery(db,p.key,'unpaid','ip',{fetcher:async()=>{throw Error('offline');},now:42000}));
 db.sqlite.prepare('UPDATE archive_search_jobs SET lease_until=999999').run();
 db.sqlite.exec(readFileSync(new URL('./search-schema.sql',import.meta.url),'utf8'));
 assert.equal(db.sqlite.prepare('SELECT lease_until FROM archive_search_jobs').get().lease_until,0);
 const bad=provider({fail:true});await assert.rejects(paidQuery(db,bad.key,'uncertain','ip',{fetcher:bad.fetcher,now:42001}));
 db.sqlite.exec(readFileSync(new URL('./search-schema.sql',import.meta.url),'utf8'));
 assert.equal(db.sqlite.prepare("SELECT lease_until FROM archive_search_jobs WHERE status='failed' AND lease_until>0").get().lease_until,45601);
 assert.equal(allowance(db),3687);db.sqlite.close();
});
test('per-client new-query limit stops paid calls but cached queries remain available',async()=>{
 const db=database(),p=provider();for(let i=0;i<10;i++)await paidQuery(db,p.key,'query '+i,'one-ip',{fetcher:p.fetcher,now:50000});
 await assert.rejects(paidQuery(db,p.key,'eleven','one-ip',{fetcher:p.fetcher,now:50000}),error=>error.status===429);
 const cached=await paidQuery(db,p.key,'query 0','one-ip',{fetcher:p.fetcher,now:50000});assert(cached.cached);assert.equal(p.calls.length,10);db.sqlite.close();
});
test('current public membership excludes withdrawn rows in an older private vector snapshot',()=>{
 const matrix=new Float32Array(2*768);matrix[0]=1;matrix[768+1]=1;
 const pub={assets:[{id:'kept',media:{large:{sha256:'a'.repeat(64)}}}]};pub.assetsById=new Map(pub.assets.map(a=>[a.id,a]));
 const manifest={schemaVersion:1,contractId:config.contractId,contract:{model:config.model,dimensions:3072,searchDimensions:768,queryPrefix:config.queryPrefix},encoding:'IEEE754-float32-little-endian-row-major',uniqueImageCount:2,
 files:[{key:config.matrixKey,sha256:config.matrixSha256,bytes:matrix.byteLength,dimensions:768}],rows:[{row:0,inputPreviewSha256:'a'.repeat(64),assetIds:['kept']},{row:1,inputPreviewSha256:'b'.repeat(64),assetIds:['withdrawn']}]};
 const index=validateIndex(manifest,matrix.buffer,pub);assert.equal(index.active.length,1);
 assert.deepEqual(rank(index,[1,...Array(767).fill(0)],pub).map(x=>x.id),['kept']);
 const missing={...pub,assets:[...pub.assets,{id:'missing'}]};assert.throws(()=>validateIndex(manifest,matrix.buffer,missing));
 const wrong=structuredClone(manifest);wrong.rows[0].inputPreviewSha256='c'.repeat(64);assert.throws(()=>validateIndex(wrong,matrix.buffer,pub));
});
