import {archiveConfig} from './config.js';
import {selectAssets} from './catalogue.js';
export async function searchDescriptions(q,{revision,signal,fetcher=fetch,config=archiveConfig}={}){
 if(!config.searchUrl)throw Error('description search is unavailable. filename search still works.');
 const response=await fetcher(config.searchUrl,{method:'POST',credentials:'omit',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({q}),signal});
 if(!response.ok){
  const message=response.status===429?'description search limit reached. filename search still works.':'description search is unavailable. filename search still works.';
  throw Error(message);
 }
 const payload=await response.json();
 if(payload.revision!==revision||!Array.isArray(payload.results)||payload.results.length>10000)throw Error('the archive changed. refresh to search its latest images.');
 const ids=new Set();
 for(const row of payload.results){if(typeof row.id!=='string'||ids.has(row.id)||typeof row.score!=='number'||!Number.isFinite(row.score)||Math.abs(row.score)>1.0001)throw Error('description search returned an invalid result.');ids.add(row.id);}
 return payload.results;
}
export function selectSearchAssets(assets,view,ranks,limit=60){
 const allowed=selectAssets(assets,{...view,q:'',sort:view.sort==='relevance'?'newest':view.sort});
 const byId=new Map(allowed.map(asset=>[asset.id,asset]));
 const literal=new Set(selectAssets(allowed,{...view,sort:'newest'}).map(asset=>asset.id));
 const scored=ranks.filter(row=>byId.has(row.id)).sort((a,b)=>Number(literal.has(b.id))-Number(literal.has(a.id))||b.score-a.score);
 const unique=[...new Set([...literal,...scored.map(row=>row.id)])].slice(0,limit).map(id=>byId.get(id));
 if(view.sort==='relevance')return unique;
 return selectAssets(unique,{...view,q:''});
}
