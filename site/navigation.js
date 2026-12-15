// Use the browser's page transition where supported. Plain links remain usable
// with JavaScript disabled and respect mailto / external destinations.
if (!('onpageswap' in window) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || url.protocol !== 'http:' && url.protocol !== 'https:' || url.pathname === location.pathname && url.hash) return;
    event.preventDefault();
    document.body.animate([{opacity: 1}, {opacity: 0}], {duration: 175, fill: 'forwards', easing: 'ease-in-out'}).finished.then(() => location.assign(url.href));
  });
  document.body.animate([{opacity: 0}, {opacity: 1}], {duration: 175, easing: 'ease-in-out'});
  addEventListener('pageshow', () => { document.getAnimations().forEach(animation => animation.cancel()); });
}

// A small, once-only text entrance. Content stays visible without JavaScript.
if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
  const entrance = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.animate([
        { opacity: 0, transform: 'translateY(5px)' },
        { opacity: 1, transform: 'translateY(0)' }
      ], { duration: 650, easing: 'cubic-bezier(.22, 1, .36, 1)' });
      entrance.unobserve(entry.target);
    }
  }, { threshold: 0.15 });
  document.querySelectorAll('main h1, main h2, main p, figcaption, footer p').forEach(element => entrance.observe(element));
}
