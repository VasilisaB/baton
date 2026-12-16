// Light wheel easing on the real document scroll. Touch and keyboard retain
// their native behaviour; gallery restoration always cancels old momentum.
(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let scroll;

  function initialise() {
    if (scroll || reduced.matches || typeof window.Lenis !== 'function') return;
    scroll = new window.Lenis({
      autoRaf: true,
      lerp: 0.18,
      wheelMultiplier: 1,
      smoothWheel: true,
      syncTouch: false,
      anchors: false,
      stopInertiaOnNavigate: true,
      allowNestedScroll: true,
      prevent: element => /^(INPUT|TEXTAREA|SELECT|OPTION)$/.test(element.tagName) || element.isContentEditable
    });
  }

  function synchronise() {
    scroll?.resize();
    scroll?.reset();
  }

  function destroy() {
    scroll?.destroy();
    scroll = undefined;
  }

  document.addEventListener('archive:view-start', () => scroll?.reset());
  document.addEventListener('archive:view-ready', synchronise);
  document.addEventListener('archive:ready', synchronise);
  // Stop wheel momentum before the browser handles a key or in-page anchor.
  addEventListener('keydown', event => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) scroll?.reset();
  }, { capture: true });
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
    const url = new URL(link.href, location.href);
    if (url.origin === location.origin && url.pathname === location.pathname && url.hash) scroll?.reset();
  });
  addEventListener('pagehide', destroy);
  addEventListener('pageshow', event => { if (event.persisted) { initialise(); synchronise(); } });
  reduced.addEventListener('change', () => { if (reduced.matches) destroy(); else initialise(); });
  initialise();
})();
