import { loadCatalogue, fileFormat, readView, viewSearch, selectAssets } from './catalogue.js';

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
  if (asset.width && asset.height) { img.width = asset.width; img.height = asset.height; }
  img.addEventListener('error', () => {
    wrapper.replaceChildren(node('span', 'preview-failed', 'preview unavailable'));
  }, { once: true });
  img.src = large ? asset.largePreviewUrl : asset.previewUrl;
  wrapper.append(img);
  return wrapper;
}

function syncControls() {
  $('archive-search').value = view.q;
  $('archive-sort').value = view.sort;
  $('date-filter').value = view.date;
  $('date-from').value = view.from;
  $('date-to').value = view.to;
  $('format-filter').value = view.format;
  $('archive-filters').hidden = !view.filtersOpen;
  $('filter-toggle').textContent = view.filtersOpen ? 'close filters' : 'filter';
  $('filter-toggle').setAttribute('aria-expanded', String(view.filtersOpen));
  $('date-range').hidden = view.date !== 'range';
}

function renderGallery() {
  results = selectAssets(catalogue.assets, view);
  const total = catalogue.assets.length;
  const count = results.length === total ? `${total} ${total === 1 ? 'image' : 'images'}` : `${results.length} of ${total} images`;
  $('image-count').textContent = count;
  $('end-count').textContent = count;
  $('result-scope').textContent = view.q || view.date !== 'all' || view.format !== 'all' ? 'filtered images' : 'all images';
  $('catalogue-note').hidden = !catalogue.isSample;
  const invalidRange = view.date === 'range' && view.from && view.to && view.from > view.to;
  $('gallery-message').textContent = invalidRange ? 'the start date must be on or before the end date.' : 'no images found.';
  $('gallery-state').hidden = results.length > 0;
  $('reset-filters').hidden = results.length > 0 || !total;
  $('retry-catalogue').hidden = true;
  $('archive-results').setAttribute('aria-busy', 'false');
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

function restoreGallery() {
  // Preview slots have a fixed aspect ratio, so restored scrolling does not
  // depend on image downloads. Two frames let hidden content re-enter layout.
  restoringScroll = true;
  const top = galleryScroll;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.scrollTo({ top, behavior: 'instant' });
    if (returnFocus) {
      [...$('image-grid').querySelectorAll('a')].find(link => link.dataset.imageId === returnFocus)?.focus({ preventScroll: true });
    }
    requestAnimationFrame(() => { restoringScroll = false; });
  }));
}

function renderRoute({ restore = false, focus = false } = {}) {
  const isDetail = Boolean(view.image);
  gallery.hidden = isDetail;
  detail.hidden = !isDetail;
  if (isDetail) {
    renderDetail();
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (focus) $('detail-title').focus({ preventScroll: true });
  } else {
    document.title = 'archive / vasya';
    if (restore) restoreGallery();
  }
}

function updateView() {
  if (!ready) return;
  view = {
    ...view, q: $('archive-search').value,
    sort: $('archive-sort').value, date: $('date-filter').value,
    from: $('date-from').value, to: $('date-to').value,
    format: $('format-filter').value,
  };
  history.replaceState(entryState(), '', urlFor(view));
  renderGallery();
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
  $('image-count').textContent = 'loading…';
  $('retry-catalogue').hidden = $('reset-filters').hidden = true;
  try {
    catalogue = await loadCatalogue();
    const formats = [...new Set(catalogue.assets.map(fileFormat))].sort();
    $('format-filter').replaceChildren(new Option('all formats', 'all'), ...formats.map(format => new Option(format, format)));
    if (view.format !== 'all' && !formats.includes(view.format)) {
      // Retain a shared URL's filter even if its format disappeared from data.
      $('format-filter').append(new Option(view.format, view.format));
    }
    ready = true;
    renderGallery();
    renderRoute({ restore: !view.image });
  } catch (error) {
    console.warn('Archive catalogue could not be loaded.');
    $('gallery-message').textContent = 'the images could not be loaded. please try again.';
    $('image-count').textContent = 'unavailable';
    $('archive-results').setAttribute('aria-busy', 'false');
    $('retry-catalogue').hidden = false;
  }
}

controls.addEventListener('submit', event => { event.preventDefault(); updateView(); });
$('archive-search').addEventListener('input', updateView);
controls.addEventListener('change', updateView);
$('filter-toggle').addEventListener('click', () => {
  view.filtersOpen = !view.filtersOpen;
  if (ready) renderGallery();
  else syncControls();
  history.replaceState(entryState(), '', urlFor(view));
});
$('reset-filters').addEventListener('click', () => {
  view = { ...readView(''), sort: view.sort, filtersOpen: view.filtersOpen };
  syncControls();
  updateView();
  $('archive-search').focus();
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
addEventListener('pageshow', event => { if (event.persisted && !view.image) restoreGallery(); });
syncControls();
start();
