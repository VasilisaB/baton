// Read-only API. Private bucket keys come only from a verified publication.
import exclusions from './exclusions.json' with {type:'json'};
import {semanticSearch,SearchError} from './search.mjs';
const MAX_MANIFEST_BYTES = 5_000_000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const SHA = /^[a-f0-9]{64}$/;
const REV = /^[a-z0-9-]{1,60}$/;
const PLAN = /^[a-f0-9]{32}$/;
let cached = null;

export function rangeFor(header, size) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size <= 0) throw new RangeError();
  const left = match[1] ? Number(match[1]) : null;
  const right = match[2] ? Number(match[2]) : null;
  if ((left !== null && !Number.isSafeInteger(left)) || (right !== null && !Number.isSafeInteger(right))) throw new RangeError();
  if (left === null) {
    if (right <= 0) throw new RangeError();
    return {offset: Math.max(0, size - right), length: Math.min(size, right)};
  }
  if (left >= size || (right !== null && right < left)) throw new RangeError();
  return {offset: left, length: Math.min(size - 1, right ?? size - 1) - left + 1};
}

function quotedEtag(value) { return value.httpEtag || `"${value.etag}"`; }
function matches(header, etag, weak = false) {
  return !!header && header.split(',').some(value => {
    value = value.trim();
    return value === '*' || (weak ? value.replace(/^W\//, '') === etag : value === etag);
  });
}
function downloadName(name) {
  const clean = name.replace(/[\x00-\x1f\x7f/\\]/g, '_');
  const ascii = clean.replace(/[^\x20-\x7e]|[";]/g, '_') || 'photo.jpg';
  const encoded = encodeURIComponent(clean).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
function headersFor(request, env) {
  const headers = new Headers({'X-Content-Type-Options': 'nosniff', 'Vary': 'Origin'});
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim());
  const origin = request.headers.get('Origin');
  if (origin && allowed.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Expose-Headers', 'ETag, Content-Length, Content-Range, Accept-Ranges, Content-Disposition, Last-Modified');
  }
  return headers;
}
function response(request, env, text, status, extra = {}) {
  const headers = headersFor(request, env);
  headers.set('Content-Type', 'text/plain; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return new Response(request.method === 'HEAD' ? null : text, {status, headers});
}
function objectRecord(value, bucket, prefix) {
  if (!value || value.bucket !== bucket || typeof value.key !== 'string' || !value.key.startsWith(prefix) || value.key.includes('..') || !SHA.test(value.sha256) ||
      !Number.isSafeInteger(value.bytes) || value.bytes <= 0 || typeof value.etag !== 'string' || !/^"[^"\r\n]+"$/.test(value.etag)) throw new Error('Invalid media reference');
}
export function validatePublication(data, env) {
  if (![1,2].includes(data.schemaVersion) || !REV.test(data.revision) || !Array.isArray(data.assets) || !data.assets.length || data.assets.length > 10_000 ||
      !PLAN.test(data.planId) || !/^[a-f0-9]{20}$/.test(data.renderContractId)) throw new Error('Invalid publication');
  const assets = new Map();
  for (const asset of data.assets) {
    const planId = data.schemaVersion === 1 ? data.planId : asset.importPlanId;
    if (!PLAN.test(planId || '')) throw new Error('Invalid asset import');
    const previous = data.schemaVersion === 2 ? asset.previousRevisions : [];
    if (!Array.isArray(previous) || previous.length > 20 || new Set(previous).size !== previous.length ||
        previous.some(value => typeof value !== 'string' || !REV.test(value) || value === data.revision)) throw new Error('Invalid previous revisions');
    const originalPrefix = `pilot/${planId}/files/`;
    const previewPrefix = `pilot/${planId}/previews/${data.renderContractId}/`;
    if (!UUID.test(asset.id) || assets.has(asset.id) || typeof asset.filename !== 'string' || !asset.filename || asset.filename.length > 512 ||
        !/\.(?:jpg|jpeg)$/i.test(asset.filename) || /[\x00-\x1f\x7f/\\]/.test(asset.filename) ||
        !Number.isSafeInteger(asset.width) || asset.width <= 0 || !Number.isSafeInteger(asset.height) || asset.height <= 0 ||
        (asset.capturedAt !== null && !/^\d{4}-\d{2}-\d{2}$/.test(asset.capturedAt))) throw new Error('Invalid asset');
    objectRecord(asset.media.original, 'archive-originals', originalPrefix);
    for (const kind of ['thumb', 'preview', 'large']) objectRecord(asset.media[kind], 'archive-previews', previewPrefix);
    if (asset.media.original.key !== originalPrefix + asset.media.original.sha256) throw new Error('Unexpected original key');
    for (const [kind, edge] of [['thumb',256],['preview',768],['large',2048]]) {
      if (asset.media[kind].key !== `${previewPrefix}${asset.media.original.sha256}/${edge}.webp`) throw new Error('Unexpected preview key');
    }
    assets.set(asset.id, {...asset, allowedRevisions:new Set([data.revision, ...previous])});
  }
  return {...data, assetsById: assets};
}
export function applyExclusions(data, policy = exclusions) {
  if (policy.schemaVersion !== 1 || !/^e[a-f0-9]{12}$/.test(policy.revision) ||
      !Array.isArray(policy.originalSha256) || !Array.isArray(policy.largePreviewSha256) ||
      [...policy.originalSha256,...policy.largePreviewSha256].some(x => !SHA.test(x))) throw new Error('Invalid exclusion policy');
  if (policy.excludeAllGrossCameraPhotos !== undefined && typeof policy.excludeAllGrossCameraPhotos !== 'boolean') throw new Error('Invalid filename-family policy');
  const previous = policy.previousPolicyRevisions || [];
  if (!Array.isArray(previous) || previous.length > 20 || new Set(previous).size !== previous.length || previous.some(x => !/^e[a-f0-9]{12}$/.test(x))) throw new Error('Invalid previous policy revisions');
  const originals = new Set(policy.originalSha256), previews = new Set(policy.largePreviewSha256);
  const kept = data.assets.filter(asset => !originals.has(asset.media.original.sha256) && !previews.has(asset.media.large.sha256) &&
    !(policy.excludeAllGrossCameraPhotos && /^Gro(?:ß|ss) \(DSC\d{5}\)\.(?:jpg|jpeg)$/iu.test(asset.filename.normalize('NFC'))));
  if (kept.length === data.assets.length) return data;
  const revision = `${data.revision}-${policy.revision}`;
  if (!REV.test(revision)) throw new Error('Invalid filtered revision');
  const assets = kept.map(asset => ({...data.assetsById.get(asset.id), allowedRevisions:new Set([...data.assetsById.get(asset.id).allowedRevisions, revision,
    ...previous.map(value => `${data.revision}-${value}`)])}));
  return {...data, revision, assets, assetsById:new Map(assets.map(asset => [asset.id,asset]))};
}
async function publication(env) {
  const cacheKey = `${env.PUBLICATION_KEY}:${env.PUBLICATION_SHA256}:${exclusions.revision}`;
  if (cached?.key === cacheKey) return cached.promise;
  if (!SHA.test(env.PUBLICATION_SHA256 || '') || !/^pilot\/[a-f0-9]{32}\/publications\/[^/]+\.json$/.test(env.PUBLICATION_KEY || '')) throw new Error('Publication not configured');
  const promise = (async () => {
    const object = await env.PRIVATE_BUCKET.get(env.PUBLICATION_KEY);
    if (!object || object.size > MAX_MANIFEST_BYTES || object.size <= 0) throw new Error('Publication unavailable');
    const bytes = await object.arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2,'0')).join('');
    if (digest !== env.PUBLICATION_SHA256) throw new Error('Publication integrity check failed');
    const data = validatePublication(JSON.parse(new TextDecoder().decode(bytes)), env);
    const row = await env.ARCHIVE_DB.prepare('SELECT asset_count, manifest_sha256 FROM archive_publications WHERE revision = ?').bind(data.revision).first();
    const count = await env.ARCHIVE_DB.prepare('SELECT COUNT(*) AS n FROM archive_publication_assets WHERE revision = ?').bind(data.revision).first();
    if (!row || row.manifest_sha256 !== digest || row.asset_count !== data.assets.length || count?.n !== data.assets.length) throw new Error('Inventory not activated');
    return applyExclusions(data);
  })();
  cached = {key: cacheKey, promise};
  try { return await promise; } catch (error) { if (cached?.promise === promise) cached = null; throw error; }
}
function catalogue(data, origin) {
  return {isSample:false, revision:data.revision, scope:data.schemaVersion === 1 ? 'JPEG pilot' : 'JPEG archive', fullCollection:false,
    assets:data.assets.map(asset => {
      const base = `${origin}/r/${data.revision}/media/${asset.id}`;
      return {id:asset.id, filename:asset.filename, mediaType:'image/jpeg', width:asset.width, height:asset.height,
        bytes:asset.media.original.bytes, capturedAt:asset.capturedAt, previewUrl:`${base}/preview`, largePreviewUrl:`${base}/large`,
        originalUrl:`${base}/original`, tags:[], location:null, colours:[]};
    })};
}
async function media(request, env, asset, kind) {
  const record = asset.media[kind];
  const bucket = kind === 'original' ? env.ORIGINALS_BUCKET : env.PREVIEWS_BUCKET;
  const head = await bucket.head(record.key);
  if (!head) return response(request, env, 'File unavailable', 404);
  const etag = quotedEtag(head);
  if (head.size !== record.bytes || etag !== record.etag || head.customMetadata?.sha256 !== record.sha256) return response(request, env, 'File verification needs attention', 503);
  const headers = headersFor(request, env);
  headers.set('Content-Type', kind === 'original' ? 'image/jpeg' : 'image/webp');
  headers.set('ETag', etag);
  headers.set('Last-Modified', head.uploaded.toUTCString());
  headers.set('Accept-Ranges', 'bytes');
  // Revalidate access so a later withdrawal can also stop previously visited URLs.
  headers.set('Cache-Control', 'public, max-age=0, must-revalidate');
  headers.set('Content-Disposition', kind === 'original' ? downloadName(asset.filename) : 'inline');
  if (request.headers.has('If-Match') && !matches(request.headers.get('If-Match'), etag)) return response(request, env, 'Precondition failed', 412);
  if (matches(request.headers.get('If-None-Match'), etag, true)) return new Response(null, {status:304, headers});
  if (request.method === 'HEAD') { headers.set('Content-Length', String(head.size)); return new Response(null, {status:200, headers}); }
  let range = null;
  const ifRange = request.headers.get('If-Range');
  let useRange = !ifRange || ifRange === etag;
  if (ifRange && !ifRange.startsWith('"') && !ifRange.startsWith('W/')) {
    const date = Date.parse(ifRange); useRange = Number.isFinite(date) && Math.floor(head.uploaded.getTime()/1000) <= Math.floor(date/1000);
  }
  try { if (useRange) range = rangeFor(request.headers.get('Range'), head.size); }
  catch { return response(request, env, 'Requested range is not satisfiable', 416, {'Content-Range':`bytes */${head.size}`}); }
  const object = await bucket.get(record.key, {onlyIf:{etagMatches:head.etag}, ...(range ? {range} : {})});
  if (!object || !object.body) return response(request, env, 'File changed; retry', 503);
  if (range) {
    headers.set('Content-Range', `bytes ${range.offset}-${range.offset+range.length-1}/${head.size}`);
    headers.set('Content-Length', String(range.length));
  } else headers.set('Content-Length', String(head.size));
  return new Response(object.body, {status:range ? 206 : 200, headers});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      const headers = headersFor(request, env);
      headers.set('Access-Control-Allow-Methods',url.pathname==='/search'?'POST, OPTIONS':'GET, HEAD, OPTIONS');
      headers.set('Access-Control-Allow-Headers',url.pathname==='/search'?'Content-Type':'Range, If-None-Match, If-Match, If-Range');
      headers.set('Access-Control-Max-Age','3600');
      return new Response(null,{status:204,headers});
    }
    if(url.pathname==='/search') {
      if(request.method!=='POST')return response(request,env,'Method not allowed',405,{Allow:'POST, OPTIONS'});
      try {
        const data=await publication(env),result=await semanticSearch(request,env,data);
        const headers=headersFor(request,env);headers.set('Content-Type','application/json; charset=utf-8');headers.set('Cache-Control','no-store');
        return new Response(JSON.stringify(result),{headers});
      }catch(error){
        const known=error instanceof SearchError;
        const stages=['index-load','key-check','price-check','provider-preflight','budget-reserve','paid-query'];
        const diagnostic=stages.includes(error.searchStage)?error.searchStage:'search';
        return response(request,env,known?error.message:'Description search is unavailable. Filename search still works.',known?error.status:503,
          {'X-Archive-Search-Error':diagnostic,...(known&&error.retry?{'Retry-After':String(error.retry)}:{})});
      }
    }
    if (!['GET','HEAD'].includes(request.method)) return response(request,env,'Method not allowed',405,{Allow:'GET, HEAD, OPTIONS'});
    const match = /^\/r\/([a-z0-9-]{1,60})\/media\/([a-f0-9-]{36})\/(thumb|preview|large|original)$/.exec(url.pathname);
    if (!match && url.pathname !== '/catalogue.json' && url.pathname !== '/healthz') return response(request,env,'Not found',404);
    try {
      const data = await publication(env);
      if (url.pathname === '/catalogue.json' || url.pathname === '/healthz') {
        const headers = headersFor(request,env);
        headers.set('Content-Type','application/json; charset=utf-8');
        headers.set('Cache-Control','no-store');
        const catalogueEtag = `"${env.PUBLICATION_SHA256}-${exclusions.revision}"`;
        headers.set('ETag',catalogueEtag);
        if (matches(request.headers.get('If-None-Match'),catalogueEtag,true)) return new Response(null,{status:304,headers});
        const payload = url.pathname === '/healthz' ? {status:'ok',revision:data.revision,assetCount:data.assets.length} : catalogue(data,url.origin);
        const bytes = new TextEncoder().encode(JSON.stringify(payload)); headers.set('Content-Length',String(bytes.length));
        return new Response(request.method === 'HEAD' ? null : bytes,{status:200,headers});
      }
      const asset = data.assetsById.get(match[2]);
      if (!asset || !asset.allowedRevisions.has(match[1])) return response(request,env,'Not found',404);
      return await media(request,env,asset,match[3]);
    } catch { return response(request,env,'Archive temporarily unavailable',503); }
  }
};
