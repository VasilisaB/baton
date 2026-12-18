import {createSpace, normalizeSpaceLayout} from './space-view.js';
import {archiveConfig} from './config.js';
import { loadCatalogue, fileFormat, formatFamily, readView, viewSearch, selectAssets } from './catalogue.js';
import { monthDays, shiftDay, shiftMonth, chooseDay } from './calendar.js';
import {searchDescriptions,selectSearchAssets} from './search.js';

const $ = id => document.getElementById(id);
const gallery = $('gallery-view');
const detail = $('detail-view');
const controls = $('archive-controls');
let catalogue = { assets: [], isSample: false };
let view = readView(location.search);
let results = [];
let galleryScroll = history.state?.archiveScroll || 0;
let returnFocus = history.state?.archiveFocus || '';
let ready = false;
let restoringScroll = false;
let routeVersion = 0;
let searchState = {q:'',ranks:null,pending:false,error:''};
let searchController=null,searchVersion=0;
history.scrollRestoration = 'manual';

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function urlFor(next) { return location.pathname + viewSearch(next); }
function entryState(extra = {}) {
  return { ...history.state, archiveScroll: galleryScroll, archiveFocus: returnFocus, ...extra };
}
function saveEntry() { history.replaceState(entryState(), '', location.href); }

function preview(asset, large = false) {
  const wrapper = node('span', large ? 'detail-image-slot' : 'card-image-slot');
  const img = document.createElement('img');
  img.alt = large ? asset.filename : '';
  img.decoding = 'async';
  img.loading = large ? 'eager' : 'lazy';
  img.setAttribute('data-motion-media', '');
  if (asset.width && asset.height) { img.width = asset.width; img.height = asset.height; }
  let attempts = 0;
  img.addEventListener('load', () => img.style.removeProperty('opacity'));
  img.addEventListener('error', () => {
    if (!wrapper.isConnected) return;
    if (attempts < 2) {
      img.style.opacity = '0';
      const delay = [600, 1800][attempts++];
      setTimeout(() => { if (wrapper.isConnected) img.src = large ? asset.largePreviewUrl : asset.previewUrl; }, delay);
    } else wrapper.replaceChildren(node('span', 'preview-failed', 'preview unavailable'));
  });
  img.src = large ? asset.largePreviewUrl : asset.previewUrl;
  wrapper.append(img);
  return wrapper;
}

const months = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2020, i, 1))).toLowerCase());
const dayLabel = day => new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z')).toLowerCase();
const dateValue = () => view.date === 'unknown' ? 'unknown date' : view.date === 'dated' ? 'dated' : view.date === 'range' && view.from ? dayLabel(view.from) + (view.to && view.to !== view.from ? ' to ' + dayLabel(view.to) : '') : 'all dates';

function renderCalendar() {
  if (!view.calendarOpen) return;
  if (!view.month) view.month = view.from?.slice(0, 7) || new Date().toISOString().slice(0, 7);
  const [year, month] = view.month.split('-').map(Number);
  if (!$('calendar-month').options.length) $('calendar-month').replaceChildren(...months.map((label, i) => new Option(label, String(i + 1))));
  $('calendar-month').value = String(month);
  const years = [...new Set([year, new Date().getFullYear(), ...catalogue.assets.filter(a => a.capturedAt).map(a => Number(a.capturedAt.slice(0, 4)))])].sort((a, b) => b - a);
  if ([...$('calendar-year').options].map(option => option.value).join(',') !== years.join(',')) $('calendar-year').replaceChildren(...years.map(value => new Option(String(value), String(value))));
  $('calendar-year').value = String(year);
  $('calendar-label').textContent = months[month - 1] + ' ' + year + ': choose a date or range';
  const { offset, days } = monthDays(view.month);
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < offset; i++) fragment.append(node('span'));
  const focused = days.includes(view.to || view.from) ? (view.to || view.from) : days[0];
  for (const day of days) {
    const button = node('button', 'calendar-day', String(Number(day.slice(-2))));
    button.type = 'button'; button.dataset.day = day;
    button.setAttribute('aria-label', dayLabel(day));
    button.setAttribute('aria-pressed', String(view.date === 'range' && (day === view.from || day === view.to)));
    button.tabIndex = day === focused ? 0 : -1;
    if (view.date === 'range' && view.from && view.to && day > view.from && day < view.to) button.classList.add('in-range');
    fragment.append(button);
  }
  $('calendar-days').replaceChildren(fragment);
  $('calendar-hint').textContent = view.date === 'range' && view.from && !view.to ? 'choose an end date, or the same day' : 'choose a date, then an end date';
  document.querySelectorAll('[data-date-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.dateMode === view.date)));
}

function syncControls() {
  $('mode-gallery').setAttribute('aria-pressed',String(view.mode!=='space'));$('mode-space').setAttribute('aria-pressed',String(view.mode==='space'));document.body.classList.toggle('space-mode',view.mode==='space'&&!view.image);
  $('archive-search').value = view.q;
  controls.querySelectorAll('[name="sort"]').forEach(input => { input.checked = input.value === view.sort; });
  controls.querySelectorAll('[name="format"]').forEach(input => {
    input.checked = !input.disabled && (!view.formats.length || view.formats.includes(input.value));
  });
  controls.classList.toggle('filters-open', view.filtersOpen || view.calendarOpen);
  $('filter-toggle').textContent = view.filtersOpen || view.calendarOpen ? 'close filters' : 'filter';
  $('filter-toggle').setAttribute('aria-expanded', String(view.filtersOpen || view.calendarOpen));
  $('date-value').textContent = dateValue();
  $('date-toggle').setAttribute('aria-expanded', String(view.calendarOpen));
  $('date-popover').hidden = !view.calendarOpen;
  $('relevance-option').hidden=!view.semantic;
  $('sort-toggle').textContent = { newest: 'newest first', oldest: 'oldest first', filename: 'name a-z',relevance:'relevance' }[view.sort];
  $('search-submit').disabled=searchState.pending;
  $('search-status').textContent=searchState.pending?'searching…':searchState.error||
    '';
  $('search-status').hidden=!searchState.pending&&!searchState.error;
  renderCalendar();
}

function populateFormats() {
  const available = new Set(catalogue.assets.map(formatFamily));
  const labels = { jpg: 'jpgs', png: 'png', raw: 'raw', heic: 'heic' };
  const values = [...new Set(['jpg', 'png', 'raw', 'heic', ...available, ...view.formats.filter(value => value !== 'none')])];
  const legend = node('legend', 'visually-hidden', 'file formats, select any');
  $('format-filter').replaceChildren(legend, ...values.map(value => {
    const label = node('label'); const input = document.createElement('input');
    input.type = 'checkbox'; input.name = 'format'; input.value = value;
    input.disabled = !available.has(value);
    input.setAttribute('aria-label', (labels[value] || value) + (!available.has(value) ? ', not imported yet' : ''));
    label.append(input, node('span', '', labels[value] || value));
    return label;
  }));
}

function renderGallery() {
  const semantic=view.semantic&&searchState.q===view.q&&searchState.ranks;
  results = semantic?selectSearchAssets(catalogue.assets,view,searchState.ranks):selectAssets(catalogue.assets,view);
  const total = catalogue.assets.length;
  const count = results.length === total ? `${total} ${total === 1 ? 'image' : 'images'}` : `${results.length} of ${total} images`;
  $('image-count').textContent = count;
  $('end-count').textContent = count;
  $('mobile-count').textContent = count;
  $('catalogue-note').hidden = !catalogue.isSample;
  const invalidRange = view.date === 'range' && view.from && view.to && view.from > view.to;
  $('gallery-message').textContent = invalidRange ? 'the start date must be on or before the end date.' : 'no images found.';
  $('gallery-state').hidden = results.length > 0;
  $('reset-filters').hidden = results.length > 0 || !total;
  $('retry-catalogue').hidden = true;
  $('archive-results').setAttribute('aria-busy', String(searchState.pending));
  $('image-grid').hidden=view.mode==='space';
  if(view.mode==='space'){syncControls();syncSpace();return;}
  syncSpace();
  const cards = document.createDocumentFragment();
  for (const asset of results) {
    const item = node('li');
    const link = node('a', 'image-card');
    link.href = urlFor({ ...view, image: asset.id });
    link.dataset.imageId = asset.id;
    link.title = asset.filename;
    link.setAttribute('aria-label', `view ${asset.filename}`);
    const slot = node('span', 'card-preview');
    slot.append(preview(asset));
    link.append(slot, node('span', 'card-filename', asset.filename));
    item.append(link);
    cards.append(item);
  }
  $('image-grid').replaceChildren(cards);
  syncControls();
}

function formatBytes(bytes) {
  if (!bytes) return 'file size unknown';
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kb`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} mb`;
}

function renderDetail() {
  const asset = catalogue.assets.find(item => item.id === view.image);
  $('detail-back').href = urlFor({ ...view, image: '' });
  $('detail-back').textContent=view.mode==='space'?'back to space':'back to archive';
  if (!asset) {
    $('detail-title').textContent = 'image not found';
    $('detail-preview').replaceChildren(node('p', '', 'this image is no longer in the catalogue.'));
    $('file-information').replaceChildren();
    $('original-action').replaceChildren();
    $('previous-image').disabled = $('next-image').disabled = true;
    $('detail-position').textContent = '';
    document.title = 'image not found / archive';
    return;
  }
  document.title = `${asset.filename} / archive`;
  $('detail-title').textContent = asset.filename;
  $('detail-preview').replaceChildren(preview(asset, true));
  const date = asset.capturedAt ? asset.capturedAt.slice(0, 10) : 'date unknown';
  $('file-information').replaceChildren(
    node('p', '', asset.width && asset.height ? `${asset.width} × ${asset.height} px` : 'dimensions unknown'),
    node('p', '', `${formatBytes(asset.bytes)} / ${date}`),
    node('p', '', fileFormat(asset)),
  );
  if (asset.originalUrl) {
    const download = node('a', '', 'download original');
    download.href = asset.originalUrl;
    download.download = asset.filename;
    $('original-action').replaceChildren(download);
  } else {
    $('original-action').replaceChildren(node('p', '', catalogue.isSample ? 'sample preview / original not connected' : 'original not available'));
  }
  const index = results.findIndex(item => item.id === asset.id);
  $('previous-image').disabled = index <= 0;
  $('next-image').disabled = index === -1 || index >= results.length - 1;
  $('detail-position').textContent = index >= 0 ? `${index + 1} of ${results.length}` : 'outside the current results';
}

function restoreGallery(onRestored = () => {}) {
  // Preview slots have a fixed aspect ratio, so restored scrolling does not
  // depend on image downloads. Two frames let hidden content re-enter layout.
  restoringScroll = true;
  const top = galleryScroll;
  const version = routeVersion;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (version !== routeVersion) return;
    window.scrollTo({ top, behavior: 'instant' });
    if(view.mode==='space'&&returnFocus)spaceRenderer?.focusStage();
    if (returnFocus&&view.mode!=='space') {
      [...$('image-grid').querySelectorAll('a')].find(link => link.dataset.imageId === returnFocus)?.focus({ preventScroll: true });
    }
    requestAnimationFrame(() => { if (version === routeVersion) { restoringScroll = false; onRestored(); } });
  }));
}

function renderRoute({ restore = false, focus = false } = {}) {
  document.dispatchEvent(new Event('archive:view-start'));
  const isDetail = Boolean(view.image);
  const section = isDetail ? detail : gallery;
  const version = ++routeVersion;
  if (document.documentElement.dataset.motion === 'ready') section.dataset.viewMotion = 'pending';
  const reveal = () => { if (version === routeVersion) document.dispatchEvent(new CustomEvent('archive:view-ready', { detail: section })); };
  gallery.hidden = isDetail;
  spaceRenderer?.setActive(view.mode==='space'&&!isDetail);document.body.classList.toggle('space-mode',view.mode==='space'&&!isDetail);
  detail.hidden = !isDetail;
  if (isDetail) {
    renderDetail();
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (focus) $('detail-title').focus({ preventScroll: true });
    requestAnimationFrame(reveal);
  } else {
    document.title = 'archive / vasya';
    if (restore) restoreGallery(reveal); else requestAnimationFrame(reveal);
  }
}

function updateView(patch = {}, { redraw = true } = {}) {
  view = { ...view, ...patch };
  history.replaceState(entryState(), '', urlFor(view));
  if (ready && redraw) renderGallery(); else syncControls();
}

function closeCalendar(focus = false) {
  if (!view.calendarOpen) return;
  updateView({ calendarOpen: false }, { redraw: false });
  if (focus) $('date-toggle').focus();
}

function focusDay(day) {
  if (day.slice(0, 7) !== view.month) updateView({ month: day.slice(0, 7) }, { redraw: false });
  $('calendar-days').querySelectorAll('[data-day]').forEach(button => {
    button.tabIndex = button.dataset.day === day ? 0 : -1;
    if (button.tabIndex === 0) button.focus();
  });
}

function openImage(id) {
  galleryScroll = window.scrollY;
  returnFocus = id;
  saveEntry();
  view = { ...view, image: id };
  history.pushState(entryState({ archiveFromGallery: true }), '', urlFor(view));
  renderRoute({ focus: true });
}

function backToGallery(event) {
  if (!view.image) return;
  if (event && (event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
  event?.preventDefault();
  if (history.state?.archiveFromGallery) { history.back(); return; }
  view = { ...view, image: '' };
  history.replaceState(entryState({ archiveFromGallery: false }), '', urlFor(view));
  renderRoute({ restore: true });
}

function moveImage(direction) {
  const index = results.findIndex(item => item.id === view.image);
  const next = index >= 0 && results[index + direction];
  if (!next) return;
  view = { ...view, image: next.id };
  history.replaceState(entryState(), '', urlFor(view));
  renderRoute({ focus: true });
}

async function start() {
  ready = false;
  $('archive-results').setAttribute('aria-busy', 'true');
  $('gallery-state').hidden = false;
  $('gallery-message').textContent = 'loading images…';
  $('image-count').textContent = $('mobile-count').textContent = 'loading…';
  $('retry-catalogue').hidden = $('reset-filters').hidden = true;
  try {
    catalogue = await loadCatalogue();
    populateFormats();
    ready = true;
    renderGallery();
    renderRoute({ restore: !view.image });
    if(view.semantic&&view.q)runDescriptionSearch({restore:true});
  } catch (error) {
    console.warn('Archive catalogue could not be loaded.');
    $('gallery-message').textContent = 'the images could not be loaded. please try again.';
    $('image-count').textContent = $('mobile-count').textContent = 'unavailable';
    $('archive-results').setAttribute('aria-busy', 'false');
    $('retry-catalogue').hidden = false;
  } finally {
    document.dispatchEvent(new Event('archive:ready'));
  }
}

function cancelDescriptionSearch(){
  ++searchVersion;searchController?.abort();searchController=null;
  searchState={q:'',ranks:null,pending:false,error:''};
}
async function runDescriptionSearch({restore=false}={}){
  const q=$('archive-search').value.trim();
  if(!q){cancelDescriptionSearch();updateView({q:'',semantic:false,sort:view.sort==='relevance'?'newest':view.sort});return;}
  if(searchState.q===q&&searchState.ranks){updateView({q,semantic:true,sort:'relevance'});return;}
  cancelDescriptionSearch();const version=searchVersion;
  searchController=new AbortController();searchState={q,ranks:null,pending:true,error:''};
  // Keep the existing grid in place until the requested ranking is available.
  updateView({q,semantic:true,sort:restore?view.sort:'relevance'},{redraw:false});
  $('archive-results').setAttribute('aria-busy','true');
  try{
    const ranks=await searchDescriptions(q,{revision:catalogue.revision,signal:searchController.signal});
    if(version!==searchVersion)return;
    searchState={q,ranks,pending:false,error:''};renderGallery();
    if(view.image)renderDetail();
  }catch(error){
    if(version!==searchVersion||error.name==='AbortError')return;
    searchState={q,ranks:null,pending:false,error:error.message};
    updateView({semantic:false,sort:view.sort==='relevance'?'newest':view.sort});
  }
}
controls.addEventListener('submit', event => {event.preventDefault();runDescriptionSearch();});
$('archive-search').addEventListener('input', () => {
  cancelDescriptionSearch();updateView({q:$('archive-search').value,semantic:false,sort:view.sort==='relevance'?'newest':view.sort});
});
controls.addEventListener('change', event => {
  if (event.target.name === 'sort') {
    controls.classList.remove('sort-open');
    $('sort-toggle').setAttribute('aria-expanded', 'false');
    updateView({ sort: event.target.value });
  }
  if (event.target.name === 'format') {
    // An empty selection means no formats; an absent filter means all formats.
    const selected = [...controls.querySelectorAll('[name="format"]:checked:not(:disabled)')].map(input => input.value);
    updateView({ formats: selected.length ? selected : ['none'] });
  }
});
$('date-toggle').addEventListener('click', () => {
  updateView({ calendarOpen: !view.calendarOpen }, { redraw: false });
  if (view.calendarOpen) $('calendar-days').querySelector('[tabindex="0"]')?.focus();
});
$('calendar-done').addEventListener('click', () => closeCalendar(true));
$('month-previous').addEventListener('click', () => updateView({ month: shiftMonth(view.month, -1) }, { redraw: false }));
$('month-next').addEventListener('click', () => updateView({ month: shiftMonth(view.month, 1) }, { redraw: false }));
function setCalendarMonth() {
  updateView({ month: $('calendar-year').value.padStart(4, '0') + '-' + $('calendar-month').value.padStart(2, '0') }, { redraw: false });
}
$('calendar-month').addEventListener('change', setCalendarMonth);
$('calendar-year').addEventListener('change', setCalendarMonth);
$('calendar-days').addEventListener('click', event => {
  const button = event.target.closest('[data-day]'); if (!button) return;
  updateView(chooseDay(view, button.dataset.day)); focusDay(button.dataset.day);
});
$('calendar-days').addEventListener('keydown', event => {
  const day = event.target.dataset.day; if (!day) return;
  let next;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) next = shiftDay(day, { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]);
  if (event.key === 'Home') next = shiftDay(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
  if (event.key === 'End') next = shiftDay(day, 6 - ((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
  if (event.key === 'PageUp' || event.key === 'PageDown') {
    const month = shiftMonth(day.slice(0, 7), event.key === 'PageUp' ? -1 : 1);
    const days = monthDays(month).days; next = days[Math.min(Number(day.slice(-2)), days.length) - 1];
  }
  if (next) { event.preventDefault(); focusDay(next); }
});
document.querySelectorAll('[data-date-mode]').forEach(button => button.addEventListener('click', () => {
  updateView({ date: button.dataset.dateMode, from: '', to: '', calendarOpen: false }); $('date-toggle').focus();
}));
$('filter-toggle').addEventListener('click', () => updateView({ filtersOpen: !(view.filtersOpen || view.calendarOpen), calendarOpen: false }, { redraw: false }));
$('sort-toggle').addEventListener('click', () => {
  const open = controls.classList.toggle('sort-open'); $('sort-toggle').setAttribute('aria-expanded', String(open));
  if (open) $('archive-sort').querySelector(':checked')?.focus();
});
$('reset-filters').addEventListener('click', () => {
  cancelDescriptionSearch();
  updateView({ ...readView(''), mode:view.mode, sort: view.sort==='relevance'?'newest':view.sort, filtersOpen: view.filtersOpen }); $('archive-search').focus();
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#archive-date')) closeCalendar();
  if (!event.target.closest('#archive-sort, #sort-toggle')) { controls.classList.remove('sort-open'); $('sort-toggle').setAttribute('aria-expanded', 'false'); }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (view.calendarOpen) { event.preventDefault(); closeCalendar(true); }
  if (controls.classList.contains('sort-open')) { controls.classList.remove('sort-open'); $('sort-toggle').setAttribute('aria-expanded', 'false'); $('sort-toggle').focus(); }
});
$('retry-catalogue').addEventListener('click', start);
$('image-grid').addEventListener('click', event => {
  const link = event.target.closest('a[data-image-id]');
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openImage(link.dataset.imageId);
});
$('detail-back').addEventListener('click', backToGallery);
document.querySelector('[data-gallery-link]').addEventListener('click', backToGallery);
$('previous-image').addEventListener('click', () => moveImage(-1));
$('next-image').addEventListener('click', () => moveImage(1));
addEventListener('keydown', event => {
  if (!view.image || event.altKey || event.ctrlKey || event.metaKey || /INPUT|SELECT|TEXTAREA/.test(event.target.tagName)) return;
  if (event.key === 'Escape') backToGallery(event);
  if (event.key === 'ArrowLeft') { event.preventDefault(); moveImage(-1); }
  if (event.key === 'ArrowRight') { event.preventDefault(); moveImage(1); }
});
addEventListener('popstate', () => {
  view = readView(location.search);
  galleryScroll = history.state?.archiveScroll || 0;
  returnFocus = history.state?.archiveFocus || '';
  if (!ready) return;
  renderGallery();
  renderRoute({ restore: !view.image, focus: Boolean(view.image) });
  if(view.semantic&&view.q&&searchState.q!==view.q)runDescriptionSearch({restore:true});
});
let scrollFrame = false;
addEventListener('scroll', () => {
  if (view.image || scrollFrame || restoringScroll) return;
  scrollFrame = true;
  requestAnimationFrame(() => {
    if (!view.image && !restoringScroll) { galleryScroll = window.scrollY; saveEntry(); }
    scrollFrame = false;
  });
}, { passive: true });
let spaceRenderer=null,spaceScores=null,spaceLoad=null,spaceVersion=0;
async function syncSpace(){
  const version=++spaceVersion;
  if(view.mode!=='space'){spaceRenderer?.setActive(false);$('space-view').hidden=true;return;}
  try{
    if(!spaceScores){spaceLoad||=fetch(archiveConfig.spaceLayoutUrl,{credentials:'omit',cache:'no-store'}).then(r=>{if(!r.ok)throw Error('Space unavailable');return r.json();}).then(normalizeSpaceLayout);spaceScores=await spaceLoad;}
    if(version!==spaceVersion||view.mode!=='space')return;
    spaceRenderer||=createSpace($('space-view'),{onPreview:openImage});
    const assets=results.filter(a=>spaceScores.has(a.id)).map(a=>({...a,scores:spaceScores.get(a.id),thumbUrl:/\/media\/[a-f0-9-]+\/preview$/.test(a.previewUrl)?a.previewUrl.replace(/\/preview$/,'/thumb'):a.previewUrl}));
    spaceRenderer.setAssets(assets);spaceRenderer.setActive(!view.image);$('gallery-state').hidden=assets.length>0;
    if(!assets.length)$('gallery-message').textContent='no images found.';
  }catch{spaceLoad=null;spaceRenderer?.clear();$('gallery-state').hidden=false;$('gallery-message').textContent='space could not be loaded. please try again.';$('retry-catalogue').hidden=false;}
}
function changeMode(mode){if(view.mode===mode)return;updateView({mode});renderRoute();}
$('mode-gallery').addEventListener('click',()=>changeMode('gallery'));
$('mode-space').addEventListener('click',()=>changeMode('space'));

let lastCatalogueCheck=Date.now();
let membershipHealthy=true;
async function refreshPublicMembership(){
  if(!ready)return;
  lastCatalogueCheck=Date.now();
  try{
    const fresh=await loadCatalogue();
    if(fresh.revision===catalogue.revision&&membershipHealthy)return;membershipHealthy=true;
    catalogue=fresh;cancelDescriptionSearch();populateFormats();renderGallery();
    if(view.image)renderDetail();
    if(view.semantic&&view.q)runDescriptionSearch({restore:true});
  }catch{membershipHealthy=false;if(view.mode==='space')spaceRenderer?.clear();}
}
setInterval(()=>{if(!document.hidden&&view.mode==='space')refreshPublicMembership();},60000);
addEventListener('pageshow', event => {if(event.persisted){refreshPublicMembership();if(!view.image)restoreGallery();}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&Date.now()-lastCatalogueCheck>30000)refreshPublicMembership();});
addEventListener('pagehide', () => { ++routeVersion; restoringScroll = false; });
syncControls();
start();
