# Archive connection

The archive is one static page in the existing portfolio. Preview it with `npm run dev`, then open `http://localhost:5173/baton/archive.html`. Build with `npm run build`; the existing GitHub Pages workflow copies the complete `site/` folder, including the archive. No framework or production dependency was added.

## Changed files

| File | Purpose |
| --- | --- |
| `site/archive.html`, `site/archive.css` | Gallery, controls, responsive grid and detail layout |
| `site/archive/app.js` | Rendering, keyboard controls, result navigation and history/scroll restoration |
| `site/archive/catalogue.js` | Replaceable data adapter, validation, search, filters, sorting and URL state |
| `site/archive/config.js` | Public catalogue endpoint setting |
| `site/archive/sample-catalogue.json` | Six explicitly labelled sample slots using three existing assets |
| `site/index.html`, `site/contact.html` | Activate the existing archive header links |
| `site/navigation.js` | Keep original downloads out of page-transition interception |
| `scripts/dev.mjs` | Serve JSON with its correct content type |
| `tests/archive.test.mjs`, `package.json` | Dependency-free checks and test command |
| `README.md`, `ARCHIVE.md` | Preview instructions and cloud connection handoff |

## Public configuration

Edit `site/archive/config.js` when the other project has a public catalogue endpoint:

```js
export const archiveConfig = Object.freeze({
  catalogueUrl: 'https://YOUR-PUBLIC-ENDPOINT/catalogue.json',
});
```

Leave `catalogueUrl: null` to use the labelled six-slot sample catalogue. Its three portfolio assets are shown twice, in the same order as Figma. Their capture dates are unknown; camera originals are not connected. Sample image dimensions and byte sizes come from the existing files.

The configured endpoint should return this envelope (an array of assets also works):

```json
{
  "isSample": false,
  "assets": [{
    "id": "stable-opaque-id",
    "filename": "IMG_1234.JPG",
    "mediaType": "image/jpeg",
    "width": 6000,
    "height": 4000,
    "bytes": 12345678,
    "capturedAt": "2026-12-15T12:30:00Z",
    "previewUrl": "https://YOUR-MEDIA-ENDPOINT/previews/stable-opaque-id.jpg",
    "largePreviewUrl": "https://YOUR-MEDIA-ENDPOINT/large/stable-opaque-id.jpg",
    "originalUrl": null,
    "tags": [],
    "location": null,
    "colours": []
  }]
}
```

The example's metadata is illustrative, not sample photo metadata. Supply actual values or `null`. Use unique stable IDs, including when filenames repeat. Dates accept ISO dates or timestamps. Date ranges compare the recorded calendar date inclusively; unknown dates are excluded from ranges and always sort last in both date orders. Ties keep catalogue order. File-format options come from filename extensions, falling back to media types. Filename search also checks available tags. These are the only two filters.

Relative media URLs resolve against the catalogue URL, not the portfolio origin. URLs must use HTTP or HTTPS and must not embed usernames/passwords. Prefer HTTPS in production. A `largePreviewUrl` can fall back to `previewUrl` for a small pilot, but production browsing should use thumbnails and detail should use a larger rendered preview. Camera originals are requested only after the visitor follows a connected download link. Set `originalUrl` to the actual downloadable original or leave it `null`; unavailable originals never get a fake download button.

## Other-chat handoff

- Publish a read-only JSON snapshot or API matching the contract above. `loadCatalogue()` in `site/archive/catalogue.js` is the single replaceable adapter if the API shape differs.
- Permit the production origin `https://vasilisab.github.io` in catalogue CORS, and `http://localhost:5173` for local previews when desired. Requests use `credentials: 'omit'`. Do not require a storage key, bearer secret or login cookie in this public client.
- Serve previews with correct image content types. The grid retains source aspect ratios. Non-image originals can use a rendered image preview with their real original filename and format.
- Set an appropriate `Content-Disposition: attachment; filename=...` on cross-origin downloads. The browser may ignore an HTML `download` attribute across origins. RAW and rendered JPEG exports must remain separate resources; the current action is the original only.
- Return public-safe fields only. Path manifests, private EXIF/location data, recovery records, API keys, storage credentials and embeddings do not belong in the catalogue. Metadata is public once supplied to this page.
- Semantic requests can later be added inside this adapter against a public search API; Gemini credentials and provider calls stay on the backend. No AI or storage SDK is present in the frontend.

## Navigation and verification

`archive.html?image=ID` is a refreshable GitHub Pages-compatible detail URL. Search, date/format filters, sort and expanded-filter state live in query parameters. Opening an image creates a browser history entry; next/previous replaces only its image ID and follows the current filtered order. Back and Escape return to the gallery. History state restores scroll position and keyboard focus, including after a detail refresh. Direct detail links provide a visible return link without assuming a previous page exists.

Run `npm test` for adapter, filtering, sorting, URL round-trip and sample-file integrity checks. Desktop uses six columns, intermediate tablet four, and mobile three. At 390 px the header remains a single four-column row; very narrow screens reflow it into two rows. All image slots use `object-fit: contain`, preserve layout while loading and show a plain-text fallback if a preview fails. Loading, failed-catalogue, retry, empty-results and clear-filter states are built in.

Verified in Chrome at 1440 px, 390 px and 320 px: correct columns, no horizontal overflow, exact desktop/mobile preview slot sizes, and the transparent fixed header. At the reference desktop size the grid starts at 376 px, or 484 px with filters open; at 390 px it starts at 344 px. Checked filename search, both filter controls, all sort choices, result counts, distinct image details, previous/next boundaries, detail refresh, direct detail links, Escape and visible back navigation. A scrolled mobile return restored the 135 px scroll position and the originating card's keyboard focus. An isolated copy of the build verified catalogue-failure/retry handling and a failed thumbnail with a working larger detail preview. Production sample data and configuration were not changed for those failure checks.

The GitHub Pages workflow publishes this page with the rest of the portfolio. Until a public catalogue URL is configured, it serves the labelled sample catalogue.
