// Use the browser's page transition where supported. Plain links remain usable
// with JavaScript disabled and respect mailto / external destinations.
if (!('onpageswap' in window) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || url.protocol !== 'http:' && url.protocol !== 'https:' || url.pathname === location.pathname && url.hash) return;
    event.preventDefault();
    document.body.animate([{opacity: 1}, {opacity: 0}], {duration: 175, fill: 'forwards', easing: 'ease-in-out'}).finished.then(() => location.assign(url.href));
  });
  document.body.animate([{opacity: 0}, {opacity: 1}], {duration: 175, easing: 'ease-in-out'});
  addEventListener('pageshow', () => { document.getAnimations().forEach(animation => animation.cancel()); });
}
