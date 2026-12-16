import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../site/motion.js', import.meta.url), 'utf8');
const flush = () => new Promise(resolve => setImmediate(resolve));

function browser({ reduced = false } = {}) {
  const events = new Map();
  const timers = new Map();
  const animations = [];
  const destinations = [];
  let fontResolve;
  const font = new Promise(resolve => { fontResolve = resolve; });
  const root = { dataset: {}, removeAttribute(name) { if (name === 'data-font-pending') delete this.dataset.fontPending; } };
  class Element {
    constructor(name) { this.name = name; }
    animate(frames, options) {
      let resolve, reject;
      const animation = { target: this, frames, options, cancelled: false,
        finished: new Promise((a, b) => { resolve = a; reject = b; }),
        finish: () => resolve(),
        cancel() { this.cancelled = true; reject(new Error('cancelled')); }
      };
      animations.push(animation);
      return animation;
    }
  }
  const main = new Element('main');
  const footer = new Element('footer');
  const on = (name, fn, options) => {
    const listeners = events.get(name) || [];
    listeners.push({ fn, once: options?.once }); events.set(name, listeners);
  };
  const emit = (name, event = {}) => {
    for (const listener of [...events.get(name) || []]) {
      listener.fn(event);
      if (listener.once) events.set(name, events.get(name).filter(item => item !== listener));
    }
  };
  const document = { documentElement: root, body: {},
    fonts: { check: () => false, load: () => font, ready: Promise.resolve() },
    querySelectorAll: selector => selector === 'main, .site-footer' ? [main, footer] : [],
    addEventListener: on
  };
  vm.runInNewContext(source, { document, Element, window: {}, innerHeight: 900, URL,
    location: { pathname: '/baton/', href: 'https://example.test/baton/', origin: 'https://example.test', assign: url => destinations.push(url) },
    matchMedia: () => ({ matches: reduced, addEventListener: () => {} }),
    getComputedStyle: () => ({ opacity: '1' }),
    requestAnimationFrame: callback => queueMicrotask(callback),
    setTimeout: callback => { const id = timers.size + 1; timers.set(id, callback); return id; },
    clearTimeout: id => timers.delete(id), addEventListener: on
  });
  function click(href, options = {}) {
    const link = { href, target: options.target || '', hasAttribute: name => name === 'download' && Boolean(options.download) };
    const event = { button: 0, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, ...options, target: { closest: () => link } };
    emit('click', event);
    return event;
  }
  return { root, animations, destinations, emit, click, fontResolve, timers };
}

test('content stays covered until font metrics settle; header never moves or fades', async () => {
  const page = browser();
  assert.equal(page.root.dataset.motion, 'pending');
  page.emit('DOMContentLoaded');
  await flush();
  assert.equal(page.animations.length, 0);
  page.fontResolve();
  await flush();
  assert.equal(page.root.dataset.motion, 'ready');
  assert.equal(page.root.dataset.fontPending, undefined);
  assert.deepEqual(page.animations.map(animation => animation.target.name), ['main', 'footer']);
  for (const animation of page.animations) {
    assert.ok(animation.frames.every(frame => Object.keys(frame).join(',') === 'opacity'));
    animation.finish();
  }
  await flush();
  assert.ok(page.animations.every(animation => animation.cancelled));
});

test('downloads, external links, modifiers, same-page queries and anchors remain native', () => {
  const page = browser();
  const cases = [
    ['https://example.test/baton/archive.html', { ctrlKey: true }],
    ['https://example.test/baton/archive.html', { button: 1 }],
    ['https://example.test/baton/archive.html', { target: '_blank' }],
    ['https://example.test/baton/photo.jpg', { download: true }],
    ['https://other.example.test/', {}], ['mailto:hello@example.test', {}],
    ['https://example.test/baton/#content', {}], ['https://example.test/baton/?q=photo', {}],
    ['https://example.test/baton/archive.html', { defaultPrevented: true }]
  ];
  for (const [url, options] of cases) {
    const event = page.click(url, options);
    assert.equal(event.defaultPrevented, Boolean(options.defaultPrevented));
  }
  assert.equal(page.animations.length, 0);
});

test('back/forward cache cancels a stale navigation without leaving faded content', async () => {
  const page = browser();
  const click = page.click('https://example.test/baton/contact.html');
  assert.equal(click.defaultPrevented, true);
  assert.equal(page.animations.length, 2);
  page.emit('pageshow', { persisted: true });
  await flush();
  assert.equal(page.root.dataset.motion, 'ready');
  assert.ok(page.animations.every(animation => animation.cancelled));
  assert.deepEqual(page.destinations, []);
  page.emit('DOMContentLoaded');
  page.fontResolve();
  await flush();
  assert.equal(page.animations.length, 2, 'late resource promises must not replay an entrance after Back');
  page.click('https://example.test/baton/contact.html');
  page.animations.slice(2).forEach(animation => animation.finish());
  await flush();
  assert.deepEqual(page.destinations, ['https://example.test/baton/contact.html']);
});

test('reduced motion stays native; stalled resources cannot leave the page hidden', () => {
  const reduced = browser({ reduced: true });
  assert.equal(reduced.root.dataset.motion, undefined);
  assert.equal(reduced.click('https://example.test/baton/contact.html').defaultPrevented, false);
  const stalled = browser();
  assert.equal(stalled.root.dataset.motion, 'pending');
  [...stalled.timers.values()][0]();
  assert.equal(stalled.root.dataset.motion, 'ready');
});
