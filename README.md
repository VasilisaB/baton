# vasya / a personal archive

Static home and contact pages built from section 2 of the port 2026 Figma file, plus the responsive archive gallery.

- Source: `site/`
- Build: `npm run build`
- Local preview: `npm run dev`
- Output: `dist/`
- Archive preview: http://localhost:5173/baton/archive.html
- Archive adapter, public configuration and data contract: [ARCHIVE.md](ARCHIVE.md)
- Checks: `npm test`
- Published address: https://vasilisab.github.io/baton/
- Archive address: https://vasilisab.github.io/baton/archive.html

Noka Light is loaded from the owner's Adobe Fonts web project `portfolio 2026` (`fxe5fqp`). Keep that project active in Adobe Fonts. Desktop font files are never published.

Motion adapts the masked line reveals and gentle ease-out fades seen in [Squarespace Foundations](https://brand.squarespace.com/photography). The header and page containers never translate. Text masks are authored in HTML, fonts settle before the entrance, image dimensions reserve space, and the scrollbar gutter stays consistent across pages. Reduced-motion preferences preserve direct navigation. Gallery Back restores scrolling before revealing its content.

The build fingerprints the motion scripts and styles so browsers load a matching version after deployment. Motion checks cover deferred fonts, native downloads and modified links, resource failure, reduced motion and Back/forward cache restoration.

Wheel and trackpad scrolling use light easing via the locally hosted Lenis 1.3.30 release (`lerp: 0.18`, normal scroll distance). Touch, keyboard and anchor handling remain native. Gallery view changes cancel inertia before restoring scroll, and reduced-motion preferences disable the enhancement. The vendored distribution comes from the official npm package; its MIT licence is in `site/vendor/lenis.LICENSE.txt`.

Original React source remains in git history and the `src` directory; production is built from `site/` only.
