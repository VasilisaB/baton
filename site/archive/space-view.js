import {createThumbnailPool} from './space-media.js';
import {PHOTO_EDGE,CONCEPTS,clamp,positionFor,nearestNeighbours,focusCamera,cameraFor,visibleCards,depthAppearance,panCamera} from './space-math.js';
export function normalizeSpaceLayout(p){if(p?.schemaVersion!==1||!Array.isArray(p.items))throw Error('Invalid Space layout');const map=new Map();for(const a of p.items){if(!/^[a-f0-9-]{36}$/.test(a.id)||map.has(a.id)||!CONCEPTS.every(c=>Number.isFinite(a.scores?.[c])&&a.scores[c]>=1&&a.scores[c]<=5))throw Error('Invalid Space item');map.set(a.id,{...a.scores});}return map;}
export function createSpace(root,{onPreview}){
const $=n=>root.querySelector(`[data-space="${n}"]`),stage=$('stage'),world=$('world'),pool=new Map(),markers=new Map(),media=createThumbnailPool({capacity:innerWidth<=760?64:128}),reduced=matchMedia('(prefers-reduced-motion: reduce)');
let items=[],positions=new Map(),focus=null,general=null,preset='overview',active=false,initial=true,camera={cx:0,cy:0,cz:0,yaw:-.48,pitch:.16,distance:1100},animation=null,raf=0,timer=null,pendingId=null,lastDrag=0,drag=null,pointers=new Map(),pinch=0;
const limit=()=>innerWidth<=760?48:96;
function invalidate(){if(active&&!raf&&!document.hidden)raf=requestAnimationFrame(draw);}
function release(id){const e=pool.get(id);if(!e)return;e.cancelled=true;e.handle?.release();for(const img of e.images){img.onload=img.onerror=null;img.removeAttribute('src');}e.node.remove();pool.delete(id);}
function clearPool(){for(const id of [...pool.keys()])release(id);}
function cancel(){clearTimeout(timer);timer=null;pendingId=null;root.querySelectorAll('.pending-selection').forEach(n=>n.classList.remove('pending-selection'));}
function move(next,animate=true){if(!animate||reduced.matches){camera={...next};animation=null;}else animation={start:performance.now(),from:{...camera},to:next};invalidate();}
function ranked(){return CONCEPTS.includes(preset)?[...items].sort((a,b)=>b.scores[preset]-a.scores[preset]||a.id.localeCompare(b.id)):items;}
function syncFocus(){const a=focus&&items.find(a=>a.id===focus.id);$('focus').hidden=!a;stage.dataset.selected=a?.id||'';if(!a)return;$('name').textContent=a.filename;const menu=$('neighbours'),key=a.id+focus.neighbours.map(n=>n.item.id).join();if(menu.dataset.key!==key){menu.dataset.key=key;menu.replaceChildren(new Option('neighbours',''));focus.neighbours.forEach((n,i)=>menu.append(new Option(`${i+1} / ${n.item.filename}`,n.item.id)));}}
function reset(animate=true){cancel();focus=null;general=null;syncFocus();move(cameraFor(ranked(),preset,positions),animate);}
function select(id){if(!items.some(a=>a.id===id))return;if(!general)general={...camera};focus={id,neighbours:nearestNeighbours(items,id)};syncFocus();move(focusCamera(items,id,positions,stage.clientWidth,stage.clientHeight,camera).camera);}
function deselect(){cancel();if(!focus)return;focus=null;syncFocus();const previous=general||cameraFor(ranked(),preset,positions);general=null;move(previous);}
function preview(id,e){e?.preventDefault();e?.stopPropagation();cancel();onPreview(id);}
function loadCard(e,retry=false){
  const generation=++e.generation;e.handle?.release();
  if(retry)media.invalidate(e.item.thumbUrl);
  e.failed=false;e.node.classList.remove('unavailable');e.node.dataset.mediaState='loading';
  e.handle=media.acquire(e.item.thumbUrl);
  const fail=()=>{if(e.cancelled||generation!==e.generation)return;e.failed=true;e.node.classList.remove('ready');e.node.classList.add('unavailable');e.node.dataset.mediaState='error';};
  e.handle.promise.then(url=>{
    if(e.cancelled||generation!==e.generation)return;
    e.images[0].onload=()=>{if(e.cancelled||generation!==e.generation)return;e.node.classList.add('ready');e.node.dataset.mediaState='ready';};
    for(const img of e.images){img.onerror=fail;img.src=url;}
  },fail);
}
function card(a){
  const node=document.createElement('button');node.type='button';node.className='space-card';node.dataset.id=a.id;
  node.setAttribute('aria-label',`select ${a.filename}`);node.setAttribute('aria-pressed','false');
  const r=clamp(a.width/a.height||1,.2,5);
  node.style.width=`${r>=1?PHOTO_EDGE:PHOTO_EDGE*r}px`;node.style.height=`${r>=1?PHOTO_EDGE/r:PHOTO_EDGE}px`;
  const images=[];
  for(const side of ['front','back']){
    const face=document.createElement('span'),img=document.createElement('img'),error=document.createElement('span');
    face.className=`space-face space-${side}`;face.setAttribute('aria-hidden','true');img.alt='';img.draggable=false;img.decoding='async';
    error.className='space-thumb-error';error.textContent='preview unavailable';face.append(img,error);node.append(face);images.push(img);
  }
  for(const side of ['top','bottom','left','right']){const edge=document.createElement('span');edge.className=`space-edge space-edge-${side}`;edge.setAttribute('aria-hidden','true');node.append(edge);}
  $('cards').append(node);
  const entry={node,images,item:a,cancelled:false,failed:false,generation:0,handle:null};
  node.onclick=e=>{if(e.altKey||e.shiftKey||e.metaKey||performance.now()-lastDrag<220||e.detail>1)return;if(entry.failed)loadCard(entry,true);cancel();pendingId=a.id;node.classList.add('pending-selection');timer=setTimeout(()=>{timer=null;node.classList.remove('pending-selection');if(pendingId===a.id){pendingId=null;select(a.id);}},e.detail===0?0:380);};
  node.ondblclick=e=>preview(a.id,e);return entry;
}
function draw(now){raf=0;if(!active||document.hidden)return;if(animation){const t=clamp((now-animation.start)/400,0,1),v=t*t*(3-2*t);for(const k of Object.keys(camera))camera[k]=animation.from[k]+(animation.to[k]-animation.from[k])*v;if(t===1)animation=null;}world.style.transform=`translateZ(${-camera.distance}px) rotateX(${camera.pitch}rad) rotateY(${camera.yaw}rad) translate3d(${-camera.cx}px,${-camera.cy}px,${-camera.cz}px)`;const priority=focus?[focus.id,...focus.neighbours.map(n=>n.item.id)]:[],shown=visibleCards(items,positions,camera,stage.clientWidth,stage.clientHeight,limit(),priority),wanted=new Set(shown.map(a=>a.id));for(const id of [...pool.keys()])if(!wanted.has(id))release(id);for(const a of items){const p=positions.get(a.id),n=markers.get(a.id);n.style.transform=`translate3d(${p.x}px,${p.y}px,${p.z}px)`;n.style.opacity=String(depthAppearance(p,camera).opacity*.8);n.hidden=wanted.has(a.id);}for(const a of shown){let e=pool.get(a.id);if(!e){e=card(a);pool.set(a.id,e);loadCard(e);}const p=positions.get(a.id),d=depthAppearance(p,camera,focus?.id===a.id);e.node.style.transform=`translate3d(${p.x}px,${p.y}px,${p.z}px) translate(-50%,-50%)`;e.node.style.setProperty('--card-opacity',String(d.opacity));e.node.style.setProperty('--card-blur',`${d.blur.toFixed(2)}px`);e.node.style.setProperty('--card-saturation',d.saturation.toFixed(3));e.node.style.setProperty('--mist',String(d.mist));e.node.classList.toggle('selected',focus?.id===a.id);e.node.setAttribute('aria-pressed',String(focus?.id===a.id));const rank=focus?.neighbours.findIndex(n=>n.item.id===a.id);e.node.dataset.neighbourRank=rank>=0?String(rank+1):'';}if(animation)invalidate();}
function setAssets(next){const changed=next.length!==items.length||next.some(a=>!positions.has(a.id));items=next;positions=new Map(items.map(a=>[a.id,positionFor(a.scores,a.id)]));const allowed=new Set(items.map(a=>a.id));media.prune(new Set(items.map(a=>a.thumbUrl)));for(const id of [...markers.keys()])if(!allowed.has(id)){markers.get(id).remove();markers.delete(id);}for(const id of [...pool.keys()])if(!allowed.has(id))release(id);for(const a of items)if(!markers.has(a.id)){const n=document.createElement('span');n.className='space-point';$('markers').append(n);markers.set(a.id,n);}if(focus){if(!allowed.has(focus.id))deselect();else{focus.neighbours=nearestNeighbours(items,focus.id);syncFocus();}}if(items.length&&(initial||(changed&&!focus))){const animate=!initial;initial=false;reset(animate);}invalidate();}
function setActive(value){active=value;root.hidden=!value;if(!value){cancel();if(raf)cancelAnimationFrame(raf);raf=0;clearPool();}else invalidate();}
function dolly(f){animation=null;camera.distance=clamp((1000+camera.distance)*f,180,3600)-1000;invalidate();}
$('neighbours').onchange=()=>{if($('neighbours').value)select($('neighbours').value);};$('preview').onclick=()=>{if(focus)preview(focus.id);};root.querySelectorAll('[data-space-preset]').forEach(b=>b.onclick=()=>{preset=b.dataset.spacePreset;root.querySelectorAll('[data-space-preset]').forEach(n=>n.setAttribute('aria-pressed',String(n===b)));reset();});
stage.addEventListener('wheel',e=>{e.preventDefault();if(e.altKey||e.shiftKey||e.metaKey){cancel();animation=null;camera=panCamera(camera,-e.deltaX,-e.deltaY);invalidate();}else dolly(Math.exp(clamp(e.deltaY,-120,120)*.002));},{passive:false});stage.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&![0,1].includes(e.button))return;if(e.button===1)e.preventDefault();pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){const[a,b]=[...pointers.values()];pinch=Math.hypot(a.x-b.x,a.y-b.y);drag=null;}else drag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false,pan:e.altKey||e.shiftKey||e.metaKey||e.button===1};});
stage.addEventListener('pointermove',e=>{if(!pointers.has(e.pointerId))return;const old=pointers.get(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){cancel();const[a,b]=[...pointers.values()],d=Math.hypot(a.x-b.x,a.y-b.y);if(pinch&&d)dolly(pinch/d);pinch=d;lastDrag=performance.now();return;}if(!drag||drag.id!==e.pointerId)return;if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>4)drag.moved=true;if(drag.moved){cancel();animation=null;stage.setPointerCapture(e.pointerId);stage.classList.add('dragging');if(drag.pan||e.altKey||e.shiftKey||e.metaKey)camera=panCamera(camera,e.clientX-old.x,e.clientY-old.y);else{camera.yaw+=(e.clientX-old.x)*.006;camera.pitch=clamp(camera.pitch-(e.clientY-old.y)*.006,-.9,.9);}lastDrag=performance.now();invalidate();}});
function end(e){pointers.delete(e.pointerId);if(drag?.moved)lastDrag=performance.now();drag=null;pinch=0;stage.classList.remove('dragging');if(stage.hasPointerCapture(e.pointerId))stage.releasePointerCapture(e.pointerId);}stage.addEventListener('pointerup',end);stage.addEventListener('pointercancel',end);stage.addEventListener('click',e=>{if(!e.target.closest('.space-card')&&performance.now()-lastDrag>220)deselect();});
stage.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();deselect();return;}if(e.target!==stage||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','h','H'].includes(e.key))return;e.preventDefault();animation=null;if((e.altKey||e.shiftKey||e.metaKey)&&e.key.startsWith('Arrow'))camera=panCamera(camera,e.key==='ArrowLeft'?40:e.key==='ArrowRight'?-40:0,e.key==='ArrowUp'?40:e.key==='ArrowDown'?-40:0);else{if(e.key==='ArrowLeft')camera.yaw-=.12;if(e.key==='ArrowRight')camera.yaw+=.12;if(e.key==='ArrowUp')camera.pitch=clamp(camera.pitch-.12,-.9,.9);if(e.key==='ArrowDown')camera.pitch=clamp(camera.pitch+.12,-.9,.9);}if(e.key==='+'||e.key==='=')dolly(.85);if(e.key==='-')dolly(1.18);if(e.key.toLowerCase()==='h')reset();invalidate();});
addEventListener('online',()=>{if(active)for(const e of pool.values())if(e.failed)loadCard(e,true);});addEventListener('pagehide',()=>{clearPool();media.clear();});addEventListener('pageshow',invalidate);
addEventListener('resize',()=>{clearPool();invalidate();});document.addEventListener('visibilitychange',()=>{if(document.hidden){if(raf)cancelAnimationFrame(raf);raf=0;}else invalidate();});return{setAssets,setActive,clear:()=>setAssets([]),reset,focusStage:()=>stage.focus({preventScroll:true})};
}
