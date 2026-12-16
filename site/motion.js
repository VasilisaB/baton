// Runs in the head, before content can paint. Text is never split or measured
// into new wrappers after it is visible; the small masks live in the HTML.
(() => {
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  if (reduced.matches || !Element.prototype.animate) return;

  const ease = 'cubic-bezier(0.215, 0.61, 0.355, 1)';
  const active = new Set();
  let started = false;
  let navigating = false;
  let navigationId = 0;
  let observer;
  let fallback;

  function fade(element, from, to, duration) {
    const animation = element.animate([{ opacity: from }, { opacity: to }], {
      duration, easing: ease, fill: 'both'
    });
    active.add(animation);
    animation.finished.then(() => {
      active.delete(animation);
      if (to === 1) animation.cancel(); // Return to crisp, uncomposited text.
    }, () => active.delete(animation));
    return animation;
  }

  function revealHeadings(scope = document) {
    scope.querySelectorAll('[data-reveal]:not(.reveal-active)').forEach(element => {
      if (element.closest('[hidden]')) return;
      const bounds = element.getBoundingClientRect();
      if (!observer || (bounds.top < innerHeight && bounds.bottom > 0)) element.classList.add('reveal-active');
      else observer?.observe(element);
    });
  }

  function show() {
    if (started || !document.body) return;
    started = true;
    clearTimeout(fallback);
    root.removeAttribute('data-font-pending');
    root.dataset.motion = reduced.matches ? 'off' : 'ready';
    if (reduced.matches) return;
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
          entry.target.classList.add('reveal-active');
          observer.unobserve(entry.target);
        }
      }, { rootMargin: '0px 0px -24px 0px', threshold: 0.01 });
    }
    revealHeadings();
    document.querySelectorAll('main, .site-footer').forEach(element => fade(element, 0, 1, 650));
  }

  function restore() {
    started = true;
    clearTimeout(fallback);
    ++navigationId;
    navigating = false;
    for (const animation of active) animation.cancel();
    active.clear();
    root.removeAttribute('data-font-pending');
    root.dataset.motion = reduced.matches ? 'off' : 'ready';
    document.querySelectorAll('[data-view-motion]').forEach(element => element.removeAttribute('data-view-motion'));
  }

  root.dataset.motion = 'pending';
  // An unavailable font/API must never leave the site hidden indefinitely.
  fallback = setTimeout(show, 2500);
  let archiveReady = Promise.resolve();
  if (location.pathname.endsWith('/archive.html')) {
    archiveReady = new Promise(resolve => document.addEventListener('archive:ready', resolve, { once: true }));
  }
  let fontsReady = Promise.resolve();
  if (document.fonts) {
    if (!document.fonts.check('300 14px noka')) root.dataset.fontPending = '';
    fontsReady = document.fonts.load('300 14px noka').then(() => document.fonts.ready).catch(() => {});
  }
  const domReady = new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  Promise.all([domReady, fontsReady, archiveReady]).then(() => {
    // Let final font metrics, image slots and restored scroll settle under cover.
    requestAnimationFrame(() => requestAnimationFrame(show));
  }).catch(show);

  document.addEventListener('load', event => {
    const image = event.target;
    if (image.tagName !== 'IMG' || !image.hasAttribute('data-motion-media')) return;
    Promise.resolve(image.decode?.()).catch(() => {}).then(() => {
      if (image.isConnected) image.setAttribute('data-media-ready', '');
    });
  }, true);
  document.addEventListener('error', event => {
    if (event.target.tagName === 'IMG') event.target.setAttribute('data-media-ready', '');
  }, true);
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('img[data-motion-media]').forEach(image => {
      if (image.complete) image.setAttribute('data-media-ready', '');
    });
  }, { once: true });
  document.addEventListener('animationend', event => {
    if (event.animationName === 'line-reveal') event.target.setAttribute('data-reveal-done', '');
  });

  document.addEventListener('archive:view-ready', event => {
    const section = event.detail;
    if (!section) return;
    section.removeAttribute('data-view-motion');
    if (!started || reduced.matches) return;
    revealHeadings(section);
    fade(section, 0, 1, 500);
  });

  document.addEventListener('click', event => {
    const link = event.target.closest?.('a');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download') || reduced.matches) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || !/^https?:$/.test(url.protocol) || url.pathname === location.pathname) return;
    event.preventDefault();
    if (navigating) return;
    navigating = true;
    const id = ++navigationId;
    const animations = [...document.querySelectorAll('main, .site-footer')].map(element =>
      fade(element, getComputedStyle(element).opacity, 0, 180));
    Promise.all(animations.map(animation => animation.finished.catch(() => {}))).then(() => {
      if (id === navigationId) location.assign(url.href);
    });
  });

  addEventListener('pagehide', restore);
  addEventListener('pageshow', event => { if (event.persisted) restore(); });
  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      clearTimeout(fallback);
      started = true;
      observer?.disconnect();
      restore();
    }
  });
})();
