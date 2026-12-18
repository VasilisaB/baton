// Public configuration only. This file is included in the website bundle.
export const archiveConfig = Object.freeze({
  spaceLayoutUrl: new URL('./space-layout-0f8335fbefae.json', import.meta.url).href,
  // Set to an HTTPS public catalogue snapshot or read-only API URL.
  // Relative media URLs are resolved against that catalogue URL.
  catalogueUrl: 'https://archive-api.vasilisa-boronnikova.workers.dev/catalogue.json',
  searchUrl: 'https://archive-api.vasilisa-boronnikova.workers.dev/search',
});
