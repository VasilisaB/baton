import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../site/scroll.js', import.meta.url), 'utf8');

function page(reduce = false) {
  const events = new Map();
  const instances = [];
  const calls = [];
  const preference = { matches: reduce, addEventListener(name, callback) { this.change = callback; } };
  const on = (name, callback) => events.set(name, [...events.get(name) || [], callback]);
  class Lenis {
    constructor(options) { this.options = options; instances.push(this); }
    reset() { calls.push('reset'); }
    resize() { calls.push('resize'); }
    destroy() { calls.push('destroy'); }
  }
  vm.runInNewContext(source, {
    window: { Lenis }, document: { addEventListener: on }, addEventListener: on,
    matchMedia: () => preference, URL,
    location: { href: 'https://example.test/baton/archive.html', origin: 'https://example.test', pathname: '/baton/archive.html' }
  });
  return { instances, calls, preference, emit: (name, event = {}) => {
    for (const callback of events.get(name) || []) callback(event);
  } };
}

test('gallery routing cancels momentum before native scroll and synchronises after restoration', () => {
  const browser = page();
  assert.equal(browser.instances.length, 1);
  assert.equal(browser.instances[0].options.syncTouch, false);
  assert.equal(browser.instances[0].options.wheelMultiplier, 1);
  assert.equal(browser.instances[0].options.anchors, false);
  browser.emit('archive:view-start');
  assert.deepEqual(browser.calls, ['reset']);
  browser.emit('archive:view-ready');
  assert.deepEqual(browser.calls, ['reset', 'resize', 'reset']);
  browser.emit('keydown', { key: 'PageDown' });
  assert.equal(browser.calls.at(-1), 'reset');
});

test('back/forward cache and reduced-motion changes never create competing scroll loops', () => {
  const browser = page(true);
  assert.equal(browser.instances.length, 0);
  browser.preference.matches = false;
  browser.preference.change();
  assert.equal(browser.instances.length, 1);
  browser.emit('pagehide');
  assert.equal(browser.calls.at(-1), 'destroy');
  browser.emit('pageshow', { persisted: true });
  browser.emit('pageshow', { persisted: true });
  assert.equal(browser.instances.length, 2);
  browser.preference.matches = true;
  browser.preference.change();
  assert.equal(browser.calls.at(-1), 'destroy');
  browser.emit('pageshow', { persisted: true });
  assert.equal(browser.instances.length, 2);
});
