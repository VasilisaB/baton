import { cp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root = new URL('../', import.meta.url);
const out = new URL('dist/', root);
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(new URL('site/', root), out, { recursive: true });
// Keep new motion code and its styles together for visitors with cached pages.
for (const asset of ['styles.css', 'archive.css', 'motion.js', 'archive/app.js', 'scroll.js', 'vendor/lenis-1.3.30.min.js', 'vendor/lenis-1.3.30.css']) {
  const version = createHash('sha256').update(await readFile(new URL(asset, out))).digest('hex').slice(0, 12);
  for (const page of ['index.html', 'contact.html', 'archive.html']) {
    const target = new URL(page, out);
    const html = await readFile(target, 'utf8');
    await writeFile(target, html.replaceAll(`"${asset}"`, `"${asset}?v=${version}"`));
  }
}
await writeFile(new URL('.nojekyll', out), '');
await writeFile(new URL('404.html', out), await readFile(new URL('index.html', out)));
console.log(`Built ${fileURLToPath(out)} with Noka Light via Adobe Fonts`);
