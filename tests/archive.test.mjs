import test from 'node:test';
import { monthDays, shiftDay, shiftMonth, chooseDay } from '../site/archive/calendar.js';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { normalizeCatalogue, loadCatalogue, readView, viewSearch, selectAssets, fileFormat } from '../site/archive/catalogue.js';

const base = 'https://media.example.test/catalogue/index.json';
const image = (id, filename, capturedAt, tags = []) => ({ id, filename, capturedAt, tags, mediaType: 'image/jpeg', previewUrl: `../previews/${id}.jpg`, largePreviewUrl: `../large/${id}.jpg`, originalUrl: null });
const fixture = normalizeCatalogue({ assets: [
  image('unknown', 'camera-10.heic', null),
  image('older', 'camera-2.jpg', '2020-06-10T12:00:00Z', ['garden']),
  image('newer', 'camera-1.JPG', '2024-12-15T12:00:00Z', ['garden']),
] }, base).assets;
const query = values => ({ ...readView(''), ...values });
const ids = assets => assets.map(asset => asset.id);

test('filename/tag search combines with actual format and inclusive dates', () => {
  assert.deepEqual(ids(selectAssets(fixture, query({ q: 'CAMERA-2' }))), ['older']);
  assert.deepEqual(ids(selectAssets(fixture, query({ q: 'garden', formats: ['jpg'], date: 'range', from: '2020-06-10', to: '2020-06-10' }))), ['older']);
  assert.deepEqual(ids(selectAssets(fixture, query({ date: 'unknown' }))), ['unknown']);
  assert.deepEqual(ids(selectAssets(fixture, query({ date: 'dated' }))), ['newer', 'older']);
  assert.equal(selectAssets(fixture, query({ date: 'range', from: '2025-01-01', to: '2020-01-01' })).length, 0);
  assert.equal(fileFormat(fixture[2]), 'jpg');
});

test('unknown dates stay last in both date orders; filename sort is natural', () => {
  assert.deepEqual(ids(selectAssets(fixture, query({ sort: 'newest' }))), ['newer', 'older', 'unknown']);
  assert.deepEqual(ids(selectAssets(fixture, query({ sort: 'oldest' }))), ['older', 'newer', 'unknown']);
  assert.deepEqual(ids(selectAssets(fixture, query({ sort: 'filename' }))), ['newer', 'older', 'unknown']);
});

test('deep-link query round trip preserves filters, sorting and the chosen image', () => {
  const view = query({ q: 'a & b', date: 'range', from: '2020-01-01', to: '2025-01-01', formats: ['jpg', 'heic'], sort: 'oldest', filtersOpen: true, image: 'a/b ?' });
  assert.deepEqual(readView(viewSearch(view)), view);
  assert.equal(readView('?sort=nonsense&date=bad&from=no').sort, 'newest');
  assert.equal(readView('?date=range&from=2026-02-30').from, '');
});

test('adapter resolves media against the snapshot, retains missing metadata and rejects unsafe data', () => {
  assert.equal(fixture[0].previewUrl, 'https://media.example.test/previews/unknown.jpg');
  assert.equal(fixture[0].width, null);
  assert.equal(fixture[0].capturedAt, null);
  assert.equal(fixture[0].originalUrl, null);
  assert.equal(normalizeCatalogue([{ ...image('x', 'a.jpg'), capturedAt: '2026-02-30' }], base).assets[0].capturedAt, null);
  assert.throws(() => normalizeCatalogue([image('same', 'a.jpg'), image('same', 'b.jpg')], base), /unique/);
  assert.throws(() => normalizeCatalogue([{ ...image('x', 'a.jpg'), originalUrl: 'javascript:alert(1)' }], base), /Invalid public/);
  assert.throws(() => normalizeCatalogue([{ ...image('x', 'a.jpg'), previewUrl: 'https://secret:password@example.test/photo' }], base), /Invalid public/);
});

test('remote adapter sends no credentials and reports network/schema failures', async () => {
  let request;
  const catalogue = await loadCatalogue({ config: { catalogueUrl: base }, fetcher: async (...args) => { request = args; return { ok: true, json: async () => ({ assets: [image('real', 'photo.jpg')] }) }; } });
  assert.equal(request[0], base);
  assert.equal(request[1].credentials, 'omit');
  assert.equal(catalogue.isSample, false);
  await assert.rejects(loadCatalogue({ config: { catalogueUrl: base }, fetcher: async () => ({ ok: false }) }), /request failed/);
  await assert.rejects(loadCatalogue({ config: { catalogueUrl: base }, fetcher: async () => ({ ok: true, json: async () => ({}) }) }), /assets array/);
});

test('six sample slots use the three real portfolio assets and no invented capture dates or originals', async () => {
  const data = JSON.parse(await readFile(new URL('../site/archive/sample-catalogue.json', import.meta.url), 'utf8'));
  assert.equal(data.assets.length, 6);
  assert.equal(data.isSample, true);
  assert.equal(new Set(data.assets.map(asset => asset.previewUrl)).size, 3);
  for (const asset of data.assets) {
    const file = await stat(new URL('../site/archive/' + asset.previewUrl, import.meta.url));
    assert.equal(file.size, asset.bytes);
    assert.equal(asset.originalUrl, null);
    assert.equal(asset.capturedAt, null);
  }
});


test('multiple original formats combine with OR and date/query combine with AND', () => {
  const mixed = normalizeCatalogue({ assets: [
    image('jpg', 'garden.jpg', '2024-12-15'),
    image('jpeg', 'garden.JPEG', '2024-12-15'),
    image('png', 'garden.png', '2024-12-15'),
    image('outside', 'garden.png', '2024-12-16'),
    image('different', 'street.png', '2024-12-15'),
  ] }, base).assets;
  assert.deepEqual(ids(selectAssets(mixed, query({ formats: ['jpg'] }))), ['jpg', 'jpeg']);
  assert.deepEqual(ids(selectAssets(mixed, query({ q: 'garden', formats: ['jpg', 'png'], date: 'range', from: '2024-12-15', to: '2024-12-15' }))), ['jpg', 'jpeg', 'png']);
  assert.equal(selectAssets(mixed, query({ formats: ['none'] })).length, 0);
  assert.deepEqual(readView('?format=JPEG').formats, ['jpg']);
  assert.deepEqual(readView('?format=jpg&format=png&format=jpg').formats, ['jpg', 'png']);
  assert.deepEqual(readView('?format=jpg,png').formats, ['jpg', 'png']);
  assert.deepEqual(readView('?format=all').formats, []);
});

test('calendar ranges handle leap days, reverse selection and preserved view state', () => {
  assert.equal(monthDays('2024-02').days.length, 29);
  assert.equal(monthDays('2026-02').days.length, 28);
  assert.equal(monthDays('2026-06').offset, 0);
  assert.equal(shiftDay('2024-02-28', 1), '2024-02-29');
  assert.equal(shiftDay('2024-02-29', 1), '2024-03-01');
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  let view = query({ formats: ['jpg', 'png'], sort: 'oldest', filtersOpen: true, calendarOpen: true, month: '2024-02' });
  view = chooseDay(view, '2024-02-29');
  assert.equal(view.from, '2024-02-29');
  assert.equal(view.to, '');
  view = chooseDay(view, '2024-02-20');
  assert.equal(view.from, '2024-02-20');
  assert.equal(view.to, '2024-02-29');
  assert.deepEqual(readView(viewSearch(view)), view);
  assert.equal(chooseDay(view, '2026-01-01').to, '');
});
