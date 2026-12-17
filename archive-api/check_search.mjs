#!/usr/bin/env node
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {validatePublication,applyExclusions} from './worker.mjs';
import {validateIndex,rank} from './search.mjs';
import config from './search-config.json' with {type:'json'};
const args=Object.fromEntries(Array.from({length:Math.floor((process.argv.length-2)/2)},(_,i)=>[process.argv[2+i*2].replace(/^--/,''),process.argv[3+i*2]]));
const publication=applyExclusions(validatePublication(JSON.parse(await readFile(args.publication,'utf8')),{}));
const manifestRaw=await readFile(args.manifest),matrixRaw=await readFile(args.matrix);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
if(hash(manifestRaw)!==config.manifestSha256||hash(matrixRaw)!==config.matrixSha256)throw Error('Private index hash differs');
const start=performance.now(),index=validateIndex(JSON.parse(manifestRaw),matrixRaw.buffer.slice(matrixRaw.byteOffset,matrixRaw.byteOffset+matrixRaw.byteLength),publication);
const duration=performance.now()-start;
const query=[1,...Array(767).fill(0)],ranked=rank(index,query,publication);
if(ranked.length!==publication.assets.length||ranked.some(row=>!publication.assetsById.has(row.id)))throw Error('Search whitelist differs');
console.log(`INDEX CHECK PASSED: ${index.active.length} active image rows for ${ranked.length} public entries; withdrawn rows excluded. Local validation ${duration.toFixed(2)} ms.`);
if(args.url){
 const query='Coffee cups on a table seen from above';let prior;
 for(let attempt=0;attempt<2;attempt++){
  const response=await fetch(args.url.replace(/\/$/,'')+'/search',{method:'POST',headers:{Origin:'https://vasilisab.github.io','Content-Type':'application/json','User-Agent':'PhotoArchiveSearchVerifier/1.0'},body:JSON.stringify({q:query}),signal:AbortSignal.timeout(60000)});
  if(!response.ok)throw Error('Live search status '+response.status+' ['+(response.headers.get('X-Archive-Search-Error')||'unclassified')+']: '+await response.text());
  const payload=await response.json();
  if(payload.revision!==publication.revision||payload.results.length!==ranked.length||new Set(payload.results.map(x=>x.id)).size!==ranked.length||payload.results.some(x=>!publication.assetsById.has(x.id)||!Number.isFinite(x.score)))throw Error('Public search membership differs');
  if(attempt===1&&(!payload.cached||JSON.stringify(payload.results)!==JSON.stringify(prior)))throw Error('Repeated query was not cached');
  prior=payload.results;
 }
 console.log('LIVE SEARCH CHECK PASSED: current public IDs only, stable repeat ranking, cached second request.');
}
