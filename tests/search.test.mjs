import test from 'node:test';
import assert from 'node:assert/strict';
import {searchDescriptions,selectSearchAssets} from '../site/archive/search.js';
import {readView,viewSearch} from '../site/archive/catalogue.js';
const assets=[{id:'one',filename:'camera.jpg',capturedAt:'2020-01-01',tags:[]},{id:'two',filename:'coffee.jpg',capturedAt:'2024-01-01',tags:[]},{id:'three',filename:'other.png',capturedAt:null,tags:[]}];
const view={...readView(''),q:'coffee',semantic:true,sort:'relevance'};
const ranks=[{id:'withdrawn',score:1},{id:'one',score:.9},{id:'three',score:.8},{id:'two',score:.7}];
test('current catalogue whitelist and date/format filters apply before a semantic cutoff',()=>{
 assert.deepEqual(selectSearchAssets(assets,view,ranks).map(a=>a.id),['two','one','three']);
 assert.deepEqual(selectSearchAssets(assets,{...view,date:'range',from:'2020-01-01',to:'2020-01-01'},ranks,1).map(a=>a.id),['one']);
 assert.deepEqual(selectSearchAssets(assets,{...view,formats:['png']},ranks).map(a=>a.id),['three']);
 assert.deepEqual(selectSearchAssets(assets,{...view,q:'description',sort:'oldest'},ranks).map(a=>a.id),['one','two','three']);
});
test('semantic query and relevance sorting survive detail/back URL round trips',()=>{
 const selection={...view,image:'two',date:'unknown',formats:['png']};assert.deepEqual(readView(viewSearch(selection)),selection);
 assert.equal(readView('?sort=relevance').sort,'newest');assert.equal(readView('?semantic=1').semantic,false);
});
test('description requests send only query text and no credentials or provider settings',async()=>{
 let request;
 const result=await searchDescriptions('Kaffee',{revision:'current',config:{searchUrl:'https://example.test/search'},fetcher:async(...args)=>{request=args;return {ok:true,json:async()=>({revision:'current',results:[{id:'two',score:.7}]})};}});
 assert.equal(result[0].id,'two');assert.equal(request[1].credentials,'omit');assert.equal(request[1].method,'POST');assert.deepEqual(JSON.parse(request[1].body),{q:'Kaffee'});
});
test('errors, stale publications and malformed rankings fail to filename fallback',async()=>{
 const options={revision:'current',config:{searchUrl:'https://example.test/search'}};
 await assert.rejects(searchDescriptions('x',{...options,fetcher:async()=>({ok:false,status:429})}),/limit reached/);
 await assert.rejects(searchDescriptions('x',{...options,fetcher:async()=>({ok:true,json:async()=>({revision:'old',results:[]})})}),/archive changed/);
 await assert.rejects(searchDescriptions('x',{...options,fetcher:async()=>({ok:true,json:async()=>({revision:'current',results:[{id:'one',score:NaN}]})})}),/invalid result/);
});
