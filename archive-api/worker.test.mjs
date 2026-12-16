import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import exclusions from './exclusions.json' with {type:'json'};
const modulePath = existsSync(new URL('./worker.mjs',import.meta.url)) ? './worker.mjs' : './Archive_API.mjs';
const {default:worker, rangeFor, validatePublication, applyExclusions} = await import(modulePath);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const uuid = '11111111-2222-3333-4444-555555555555';
let counter = 0;
async function fixture({multiplePlans = false, withdrawn = false} = {}) {
  const planId = 'a'.repeat(32), contract = 'b'.repeat(20);
  const stores = {originals:new Map(),previews:new Map()};
  function add(store,bucket,key,data) {
    const bytes=Buffer.from(data), digest=sha(bytes), etag=`"${digest}"`;
    const entry={bytes,digest,etag}; store.set(key,entry);
    return {bucket,key,bytes:bytes.length,sha256:digest,etag};
  }
  const originalSha=withdrawn ? exclusions.originalSha256[0] : sha('ABCDEFGHIJ');
  const media={original:add(stores.originals,'archive-originals',`pilot/${planId}/files/${originalSha}`,'ABCDEFGHIJ')};
  if(withdrawn) media.original.sha256=originalSha;
  for (const [kind,edge] of [['thumb',256],['preview',768],['large',2048]]) media[kind]=add(stores.previews,'archive-previews',`pilot/${planId}/previews/${contract}/${originalSha}/${edge}.webp`,'synthetic-'+kind);
  const data={schemaVersion:1,planId,renderContractId:contract,revision:`jpeg-test-${++counter}`,
    assets:[{id:uuid,filename:'photo-ä.jpg',width:100,height:200,capturedAt:null,media}]};
  if (multiplePlans) {
    data.schemaVersion=2;
    data.assets[0].importPlanId=planId;
    data.assets[0].previousRevisions=['jpeg-previous'];
    const other=structuredClone(data.assets[0]);
    other.id='66666666-7777-8888-9999-000000000000';
    other.importPlanId='c'.repeat(32);other.previousRevisions=[];
    for (const [kind,record] of Object.entries(other.media)) {
      record.key=record.key.replace(planId,other.importPlanId);
      if(withdrawn) {
        record.key=record.key.replace(originalSha,sha('ABCDEFGHIJ'));
        if(kind==='original') record.sha256=sha('ABCDEFGHIJ');
      }
      const store=kind==='original'?stores.originals:stores.previews;
      store.set(record.key,store.get(data.assets[0].media[kind].key));
    }
    data.assets.push(other);
  }
  const manifest=Buffer.from(JSON.stringify(data)), digest=sha(manifest);
  function bucket(store) {
    return {
      async head(key) {
        const x=store.get(key); if(!x)return null;
        return {size:x.bytes.length,etag:x.etag.slice(1,-1),httpEtag:x.etag,customMetadata:{sha256:x.digest},uploaded:new Date('2026-12-15T17:00:00Z')};
      },
      async get(key,options={}) {
        const h=await this.head(key); if(!h)return null;
        if(options.onlyIf && options.onlyIf.etagMatches!==h.etag)return h;
        const x=store.get(key); const body=options.range ? x.bytes.subarray(options.range.offset,options.range.offset+options.range.length) : x.bytes;
        return {...h,body};
      }
    };
  }
  const env={ALLOWED_ORIGINS:'https://vasilisab.github.io',PUBLICATION_KEY:`pilot/${planId}/publications/${digest}.json`,PUBLICATION_SHA256:digest,
    PRIVATE_BUCKET:{async get(){return {size:manifest.length,async arrayBuffer(){return manifest.buffer.slice(manifest.byteOffset,manifest.byteOffset+manifest.byteLength);}};}},
    ORIGINALS_BUCKET:bucket(stores.originals),PREVIEWS_BUCKET:bucket(stores.previews),
    ARCHIVE_DB:{prepare(sql){return {bind(){return {async first(){return sql.includes('COUNT') ? {n:data.assets.length} : {asset_count:data.assets.length,manifest_sha256:digest};}};}};}}};
  const request=(path,options={})=>worker.fetch(new Request('https://archive.example'+path,options),env);
  const path=kind=>`/r/${data.revision}/media/${uuid}/${kind}`;
  return {env,data,stores,request,path};
}

test('bounded single byte ranges and suffixes',()=>{
  assert.deepEqual(rangeFor('bytes=2-5',10),{offset:2,length:4});
  assert.deepEqual(rangeFor('bytes=8-99',10),{offset:8,length:2});
  assert.deepEqual(rangeFor('bytes=-3',10),{offset:7,length:3});
  assert.deepEqual(rangeFor('bytes=5-',10),{offset:5,length:5});
  for(const value of ['bytes=10-','bytes=6-2','bytes=-0','bytes=0-1,4-5','bytes=','bytes=999999999999999999999-'])assert.throws(()=>rangeFor(value,10),RangeError);
});
test('complete public catalogue exposes approved public fields and stable URLs',async()=>{
  const f=await fixture(); const result=await f.request('/catalogue.json',{headers:{Origin:'https://vasilisab.github.io'}});
  assert.equal(result.status,200);assert.equal(result.headers.get('Access-Control-Allow-Origin'),'https://vasilisab.github.io');
  const value=await result.json(); assert.equal(value.isSample,false);assert.equal(value.assets.length,1);assert.equal(value.assets[0].capturedAt,null);
  assert.equal(value.assets[0].originalUrl,'https://archive.example'+f.path('original'));
  const encoded=JSON.stringify(value); for(const hidden of ['pilot/','archive-private','b2_','relativePath','sha256','sourceMtime'])assert(!encoded.includes(hidden));
});
test('originals stream correct bytes, ranges, and Unicode download names',async()=>{
  const f=await fixture();const full=await f.request(f.path('original'));assert.equal(await full.text(),'ABCDEFGHIJ');
  const result=await f.request(f.path('original'),{headers:{Range:'bytes=2-5'}});
  assert.equal(result.status,206);assert.equal(await result.text(),'CDEF');assert.equal(result.headers.get('Content-Range'),'bytes 2-5/10');
  assert.equal(result.headers.get('Content-Length'),'4');assert(result.headers.get('Content-Disposition').includes("filename*=UTF-8''photo-%C3%A4.jpg"));
  const suffix=await f.request(f.path('original'),{headers:{Range:'bytes=-2'}});assert.equal(await suffix.text(),'IJ');
});
test('HEAD ignores range and returns full length without a body',async()=>{
  const f=await fixture();const result=await f.request(f.path('original'),{method:'HEAD',headers:{Range:'bytes=2-5'}});
  assert.equal(result.status,200);assert.equal(await result.text(),'');assert.equal(result.headers.get('Content-Length'),'10');
});
test('unsatisfiable ranges, ETag conditions and If-Range',async()=>{
  const f=await fixture();const head=await f.request(f.path('original'),{method:'HEAD'});const etag=head.headers.get('ETag');
  const bad=await f.request(f.path('original'),{headers:{Range:'bytes=100-'}});assert.equal(bad.status,416);assert.equal(bad.headers.get('Content-Range'),'bytes */10');
  const unchanged=await f.request(f.path('original'),{headers:{'If-None-Match':'W/'+etag}});assert.equal(unchanged.status,304);assert.equal(await unchanged.text(),'');
  assert.equal((await f.request(f.path('original'),{headers:{'If-Match':'"wrong"'}})).status,412);
  const changed=await f.request(f.path('original'),{headers:{Range:'bytes=0-1','If-Range':'"wrong"'}});assert.equal(changed.status,200);assert.equal(await changed.text(),'ABCDEFGHIJ');
  assert.equal((await f.request(f.path('original'),{headers:{Range:'bytes=0-1','If-Range':etag}})).status,206);
  assert.equal((await f.request(f.path('original'),{headers:{Range:'bytes=0-1','If-Range':'Mon, 01 Jan 2001 00:00:00 GMT'}})).status,200);
});
test('previews use WebP and allow intended-origin canvas access',async()=>{
  const f=await fixture();const result=await f.request(f.path('preview'),{headers:{Origin:'https://vasilisab.github.io'}});
  assert.equal(result.status,200);assert.equal(result.headers.get('Content-Type'),'image/webp');
  assert.equal(result.headers.get('Access-Control-Allow-Origin'),'https://vasilisab.github.io');assert.equal(await result.text(),'synthetic-preview');
  const other=await f.request(f.path('preview'),{headers:{Origin:'https://elsewhere.example'}});assert.equal(other.headers.get('Access-Control-Allow-Origin'),null);
});
test('writes and arbitrary/private keys have no public route',async()=>{
  const f=await fixture();assert.equal((await f.request('/catalogue.json',{method:'POST',body:'bad'})).status,405);
  for(const path of ['/archive-private/secret','/media/../../private','/r/old/media/'+uuid+'/original','/r/'+f.data.revision+'/media/00000000-0000-0000-0000-000000000000/original'])assert.equal((await f.request(path)).status,404);
  const opts=await f.request('/catalogue.json',{method:'OPTIONS',headers:{Origin:'https://vasilisab.github.io'}});assert.equal(opts.status,204);assert(!opts.headers.get('Access-Control-Allow-Methods').includes('POST'));
});
test('description search is a bounded JSON POST route with separate CORS methods',async()=>{
  const f=await fixture();
  assert.equal((await f.request('/search')).status,405);
  assert.equal((await f.request('/search',{method:'POST',body:'text'})).status,415);
  assert.equal((await f.request('/search',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://elsewhere.example'},body:'{}'})).status,403);
  assert.equal((await f.request('/search',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://vasilisab.github.io'},body:'{}'})).status,400);
  const response=await f.request('/search',{method:'OPTIONS',headers:{Origin:'https://vasilisab.github.io'}});
  assert.equal(response.status,204);assert.equal(response.headers.get('Access-Control-Allow-Methods'),'POST, OPTIONS');
  assert.equal(response.headers.get('Access-Control-Allow-Headers'),'Content-Type');
});
test('bad manifest references and duplicate IDs are rejected',async()=>{
  const f=await fixture();const changed=structuredClone(f.data);changed.assets[0].media.original.bucket='archive-private';assert.throws(()=>validatePublication(changed,f.env));
  const duplicate=structuredClone(f.data);duplicate.assets.push(duplicate.assets[0]);assert.throws(()=>validatePublication(duplicate,f.env));
});
test('manifest tampering or unseeded inventory fails closed',async()=>{
  const f=await fixture();f.env.PUBLICATION_SHA256='0'.repeat(64);const result=await f.request('/catalogue.json');assert.equal(result.status,503);assert(!((await result.text()).includes('pilot/')));
  const missing=await fixture();missing.env.ARCHIVE_DB={prepare(){return {bind(){return {async first(){return null;}};}};}};
  assert.equal((await missing.request('/healthz')).status,503);
});
test('changed objects and conditional-read races do not serve unverified bytes',async()=>{
  const f=await fixture();f.stores.originals.get(f.data.assets[0].media.original.key).bytes=Buffer.from('changed');assert.equal((await f.request(f.path('original'))).status,503);
  const race=await fixture();race.env.ORIGINALS_BUCKET.get=async()=>({size:10});assert.equal((await race.request(race.path('original'))).status,503);
});
test('completed imports share one catalogue while retaining exact per-import keys',async()=>{
  const f=await fixture({multiplePlans:true});
  assert.equal(validatePublication(f.data,f.env).assetsById.size,2);
  const result=await f.request('/catalogue.json');assert.equal(result.status,200);
  const value=await result.json();assert.equal(value.assets.length,2);assert.equal(value.scope,'JPEG archive');
  assert(!JSON.stringify(value).includes('importPlanId'));assert(!JSON.stringify(value).includes('previousRevisions'));
  for(const asset of value.assets) assert.equal((await f.request(new URL(asset.originalUrl).pathname)).status,200);
  for(const bad of [undefined,'../private','a'.repeat(31),'d'.repeat(32)]) {
    const changed=structuredClone(f.data);changed.assets[1].importPlanId=bad;
    assert.throws(()=>validatePublication(changed,f.env));
  }
  const cross=structuredClone(f.data);cross.assets[1].media.preview.key=cross.assets[0].media.preview.key;
  assert.throws(()=>validatePublication(cross,f.env));
});
test('previous media URLs work only for explicitly retained unchanged assets',async()=>{
  const f=await fixture({multiplePlans:true});
  const old='/r/jpeg-previous/media/';
  assert.equal((await f.request(old+uuid+'/original')).status,200);
  assert.equal((await f.request(old+f.data.assets[1].id+'/original')).status,404);
  assert.equal((await f.request('/r/arbitrary/media/'+uuid+'/original')).status,404);
  for(const aliases of [undefined,['../private'],['same','same'],[f.data.revision],Array(21).fill('old')]) {
    const changed=structuredClone(f.data);changed.assets[0].previousRevisions=aliases;
    assert.throws(()=>validatePublication(changed,f.env));
  }
});
test('exclusion policy removes every route for a withdrawn image while retaining other old URLs',async()=>{
  const f=await fixture({multiplePlans:true});
  const source=structuredClone(f.data);
  source.assets[1].media.original.sha256='d'.repeat(64);
  source.assets[1].media.original.key=`pilot/${source.assets[1].importPlanId}/files/${'d'.repeat(64)}`;
  for(const [kind,edge] of [['thumb',256],['preview',768],['large',2048]])source.assets[1].media[kind].key=`pilot/${source.assets[1].importPlanId}/previews/${source.renderContractId}/${'d'.repeat(64)}/${edge}.webp`;
  const data=validatePublication(source,f.env);
  const policy={schemaVersion:1,revision:'e123456789abc',originalSha256:[source.assets[0].media.original.sha256],largePreviewSha256:[]};
  const filtered=applyExclusions(data,policy);
  assert.equal(filtered.assets.length,1);assert(!filtered.assetsById.has(uuid));
  assert.equal(filtered.revision,source.revision+'-'+policy.revision);
  assert(filtered.assetsById.get(source.assets[1].id).allowedRevisions.has(source.revision));
  assert(filtered.assetsById.get(source.assets[1].id).allowedRevisions.has(filtered.revision));
  assert.equal(data.assets.length,2);
  const duplicate=applyExclusions(data,{...policy,originalSha256:[],largePreviewSha256:[source.assets[0].media.large.sha256]});
  assert.equal(duplicate.assets.length,0);
  assert.throws(()=>applyExclusions(data,{...policy,originalSha256:['bad']}));
});
test('withdrawn originals and previews return 404 under old and filtered revisions',async()=>{
  const f=await fixture({withdrawn:true});
  f.env.ORIGINALS_BUCKET.head=async()=>{throw Error('Withdrawn object read attempted');};
  f.env.PREVIEWS_BUCKET.head=async()=>{throw Error('Withdrawn preview read attempted');};
  const catalogue=await (await f.request('/catalogue.json')).json();assert.deepEqual(catalogue.assets,[]);
  assert.equal(catalogue.revision,f.data.revision+'-'+exclusions.revision);
  for(const revision of [f.data.revision,catalogue.revision,'jpeg-previous']) {
    for(const kind of ['thumb','preview','large','original'])assert.equal((await f.request(`/r/${revision}/media/${uuid}/${kind}`,{method:'HEAD'})).status,404);
  }
});
test('filtered catalogue links keep serving all media for retained photos',async()=>{
  const f=await fixture({multiplePlans:true,withdrawn:true});
  const catalogue=await (await f.request('/catalogue.json')).json();
  assert.equal(catalogue.assets.length,1);
  assert.equal(catalogue.revision,f.data.revision+'-'+exclusions.revision);
  const asset=catalogue.assets[0];
  for(const field of ['previewUrl','largePreviewUrl','originalUrl']) {
    const url=new URL(asset[field]);
    const head=await f.request(url.pathname,{method:'HEAD',headers:{Origin:'https://vasilisab.github.io'}});
    assert.equal(head.status,200);
    assert.equal(head.headers.get('Cache-Control'),'public, max-age=0, must-revalidate');
    assert.equal((await f.request(url.pathname)).status,200);
    assert.equal((await f.request(url.pathname.replace(catalogue.revision,f.data.revision),{method:'HEAD'})).status,200);
  }
});
test('all Groß filenames are withdrawn independently of known hashes, and retained previous-policy links survive',async()=>{
  const f=await fixture({multiplePlans:true});const source=structuredClone(f.data);
  source.assets[0].filename='Groß (DSC09999).jpeg';
  const data=validatePublication(source,f.env);
  const policy={schemaVersion:1,revision:'e123456789abc',originalSha256:[],largePreviewSha256:[],
    excludeAllGrossCameraPhotos:true,previousPolicyRevisions:['e111111111111']};
  const filtered=applyExclusions(data,policy);
  assert.equal(filtered.assets.length,1);assert(!filtered.assetsById.has(uuid));
  assert(filtered.assetsById.get(source.assets[1].id).allowedRevisions.has(source.revision+'-e111111111111'));
  source.assets[0].filename='DSC09999.jpg';
  assert.equal(applyExclusions(validatePublication(source,f.env),policy).assets.length,2);
  assert.throws(()=>applyExclusions(data,{...policy,previousPolicyRevisions:['bad']}));
});
