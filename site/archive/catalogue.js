import { archiveConfig } from './config.js';

/**
 * @typedef {Object} ArchiveAsset
 * @property {string} id
 * @property {string} filename
 * @property {string} mediaType
 * @property {number|null} width
 * @property {number|null} height
 * @property {number|null} bytes
 * @property {string|null} capturedAt
 * @property {string} previewUrl
 * @property {string} largePreviewUrl
 * @property {string|null} originalUrl
 * @property {string[]} tags
 * @property {{label?:string,latitude?:number,longitude?:number}|null} location
 * @property {string[]} colours
 */

function publicUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Missing media URL');
  const url = new URL(value, base);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Invalid public media URL');
  return url.href;
}

const positive = value => Number.isFinite(value) && value > 0 ? value : null;
const strings = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];
const validDay = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

export function normalizeCatalogue(payload, catalogueUrl) {
  const assets = Array.isArray(payload) ? payload : payload?.assets;
  if (!Array.isArray(assets)) throw new Error('Catalogue must contain an assets array');
  const ids = new Set();
  return {
    isSample: !Array.isArray(payload) && payload.isSample === true,
    assets: assets.map(asset => {
      if (!asset || typeof asset.id !== 'string' || !asset.id || ids.has(asset.id) || typeof asset.filename !== 'string' || !asset.filename) throw new Error('Each image needs a unique id and filename');
      ids.add(asset.id);
      const capturedAt = typeof asset.capturedAt === 'string' && /^\d{4}-\d{2}-\d{2}(T.*)?$/.test(asset.capturedAt) && validDay(asset.capturedAt.slice(0, 10)) && Number.isFinite(Date.parse(asset.capturedAt)) ? asset.capturedAt : null;
      return {
        id: asset.id, filename: asset.filename,
        mediaType: typeof asset.mediaType === 'string' ? asset.mediaType : 'application/octet-stream',
        width: positive(asset.width), height: positive(asset.height), bytes: positive(asset.bytes), capturedAt,
        previewUrl: publicUrl(asset.previewUrl, catalogueUrl),
        largePreviewUrl: publicUrl(asset.largePreviewUrl || asset.previewUrl, catalogueUrl),
        originalUrl: asset.originalUrl ? publicUrl(asset.originalUrl, catalogueUrl) : null,
        tags: strings(asset.tags), location: asset.location && typeof asset.location === 'object' ? asset.location : null,
        colours: strings(asset.colours),
      };
    }),
  };
}

/** Replace this adapter to map a future API to ArchiveAsset[]. No provider logic belongs in the UI. */
export async function loadCatalogue({ config = archiveConfig, fetcher = fetch } = {}) {
  const url = config.catalogueUrl ? new URL(config.catalogueUrl, new URL('../archive.html', import.meta.url)).href : new URL('./sample-catalogue.json', import.meta.url).href;
  const response = await fetcher(url, { credentials: 'omit', headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Catalogue request failed');
  return normalizeCatalogue(await response.json(), response.url || url);
}

export function fileFormat(asset) {
  const extension = asset.filename.match(/\.([^.]+)$/)?.[1]?.toLowerCase();
  return extension || asset.mediaType.split('/')[1] || 'unknown';
}

export function readView(search) {
  const params = new URLSearchParams(search);
  const date = params.get('date');
  const sort = params.get('sort');
  return {
    q: params.get('q') || '',
    date: ['all', 'dated', 'unknown', 'range'].includes(date) ? date : 'all',
    from: validDay(params.get('from')) ? params.get('from') : '', to: validDay(params.get('to')) ? params.get('to') : '',
    format: params.get('format') || 'all',
    sort: ['newest', 'oldest', 'filename'].includes(sort) ? sort : 'newest',
    filtersOpen: params.get('filters') === '1', image: params.get('image') || '',
  };
}

export function viewSearch(view) {
  const params = new URLSearchParams();
  if (view.q) params.set('q', view.q);
  if (view.date !== 'all') params.set('date', view.date);
  if (view.date === 'range') {
    if (view.from) params.set('from', view.from);
    if (view.to) params.set('to', view.to);
  }
  if (view.format !== 'all') params.set('format', view.format);
  if (view.sort !== 'newest') params.set('sort', view.sort);
  if (view.filtersOpen) params.set('filters', '1');
  if (view.image) params.set('image', view.image);
  const search = params.toString();
  return search ? '?' + search : '';
}

/** Unknown dates always sort last; ties retain the catalogue's original order. */
export function selectAssets(assets, view) {
  const query = view.q.trim().toLocaleLowerCase();
  return assets.filter(asset => {
    if (query && ![asset.filename, ...asset.tags].some(text => text.toLocaleLowerCase().includes(query))) return false;
    if (view.format !== 'all' && fileFormat(asset) !== view.format) return false;
    const day = asset.capturedAt?.slice(0, 10);
    if (view.date === 'unknown' && day) return false;
    if (view.date === 'dated' && !day) return false;
    if (view.date === 'range' && (!day || view.from && day < view.from || view.to && day > view.to)) return false;
    return true;
  }).sort((a, b) => {
    if (view.sort === 'filename') return a.filename.localeCompare(b.filename, undefined, { numeric: true, sensitivity: 'base' });
    if (!a.capturedAt) return b.capturedAt ? 1 : 0;
    if (!b.capturedAt) return -1;
    return (Date.parse(a.capturedAt) - Date.parse(b.capturedAt)) * (view.sort === 'oldest' ? 1 : -1);
  });
}
