# Archive API

Read-only Cloudflare Worker for completed, verified JPEG imports. The frontend remains on GitHub Pages and uses the same catalogue URL when the publication grows.

The Worker serves a complete catalogue at `/catalogue.json` and approved, revisioned media at `/r/<revision>/media/<asset-id>/<kind>`. Kinds are `thumb`, `preview`, `large` and `original`. Original downloads preserve the original bytes and use attachment filenames. GET, HEAD, conditional ETags and single byte ranges are supported. Other methods and arbitrary storage keys have no public route.

All three R2 buckets remain private. A SHA-256-verified publication in private R2 selects the permitted files. The D1 inventory must match that publication before the API serves it. Public catalogue fields exclude recovery paths, backup records and credentials. Recorded calendar dates are used; missing dates remain null. File modification nanoseconds are stored as TEXT in D1 to preserve precision.

## Deploy

The `Deploy archive API` GitHub workflow is manual (`workflow_dispatch`). It runs the API tests, fetches and verifies the private database seed, imports it into the existing D1 database, deploys the Worker, and checks the live catalogue, all image/download headers, CORS, byte ranges and sample download hashes. It prints the verified catalogue URL only after those checks pass. The workflow uses the official Cloudflare action with Wrangler major version 4; the resolved CLI version appears in its log.

Required GitHub Actions secrets are `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The deployment token needs Workers deployment, D1 write and R2 read permissions restricted to the archive's Cloudflare account. The S3 import keys are not deployment credentials and do not belong in GitHub or the frontend. The private publication and seed must be uploaded using the owner-side preparation tool before running the workflow. No additional photos are uploaded by CI.

The configuration names existing EU buckets and the existing D1 database explicitly. No account or bucket provisioning is requested. Start within the Free Worker limits; a Paid upgrade is a separate later decision.

## Validate and connect

Local protocol tests: `node --test archive-api/worker.test.mjs` from the repository root. Actual Cloudflare binding/configuration behaviour still requires the live deployment check.

The frontend already uses `archiveConfig.catalogueUrl` in `site/archive/config.js`. This update selects 620 photos from six completed imports, including the original 120. The interrupted next import is excluded. It remains a subset of the full JPEG collection. The 6-column desktop / 3-column mobile layout and date/format filters are unchanged. No secret is needed by the gallery.

Private publication schema 2 records each asset's import plan and validates its exact original and preview keys. Schema 1 remains supported for rollback. Explicit per-asset previous revisions retain existing URLs only when the builder proves that the public metadata and media are unchanged. The public JSON exposes neither import IDs nor these aliases.

`Archive_Update_Catalogue.py` in the owner's local archive tools prepares the combined private manifest and inventory seed from passed original and preview reports. All selected originals and their recovery/processing manifests must have independent verified B2 copies. With B2 capped for the day, the new, reproducible publication and SQL are uploaded to R2 only; their B2 copies can wait. No photo is uploaded again, and the helper makes no B2 requests. Before running the manual workflow, its R2-only upload must finish with `CATALOGUE DATA READY`.

Publication changes require a newly verified manifest, inventory seed and deployment. Keep earlier data and configuration for rollback. Browser-cached media use revisioned immutable URLs; withdrawing a revision does not recall copies already downloaded. This release has no owner write route, AI endpoint or automatic original/source cleanup.
# Semantic search

`POST /search` accepts only `{ "q": "description" }`, at most 200 Unicode characters and 600 UTF-8 bytes. The browser sends no credentials, provider settings or image data. The Worker embeds query text with the same stable Gemini Embedding 2 contract as the images, via Google Vertex through OpenRouter. It ranks the verified private 768-dimensional Float32 matrix and returns only current public asset IDs and similarity scores. Withdrawn rows in the historical private snapshot are skipped before ranking; exact current public coverage is required. There is no public vector-file or arbitrary R2-key route.

New queries require `OPENROUTER_SEARCH_KEY`, supplied by GitHub repository secret `ARCHIVE_OPENROUTER_SEARCH_KEY`. Use a separate OpenRouter key with a **$0.10 total cap, no reset and no expiry**. The seven-day import key is unsuitable for the deployed site. The key must never be committed or placed in frontend configuration. The deployment action stores it as a Worker secret using its documented `secrets` input.

`search-schema.sql` adds independent cache, request-limit and spending tables. A guarded SQLite trigger reserves 3,687 microdollars before each paid attempt. Successful calls settle conservatively using the higher of reported cost and observed tokens at the checked maximum rate. Uncertain failures retain their full reservation. The fixed public-search allowance is **$0.10 total**, and is not reset by deployments. There are also limits of 10 uncached queries per client per hour and 50 globally per day. Client addresses are HMAC-hashed with the server key; raw addresses and query text are not persisted in these tables. Cache entries contain hashed query identities and normalised vectors, expire after 30 days, and remain useful when new-query spending is unavailable. Requests are not retried automatically after a paid-call failure.

The form submits descriptions on Return, shows the closest 60 images, retains factual date/format filters, offers relevance sorting, and preserves detail/back state. Filename matching remains local while typing and is the fallback on a provider failure or exhausted allowance. No Cloudflare paid upgrade or managed vector database is required by this implementation. Production performance and provider compatibility must pass the live workflow before the frontend is merged to main.

Deployment order: configure the repository secret; manually run `Deploy archive API` from the semantic-search branch; verify the private index, current catalogue/media and live search/cache checks; then merge the frontend to main for GitHub Pages deployment. Keep the 100-photo withdrawal policy in every deployment and rollback.

Local checks: `node --test archive-api/*.test.mjs`, `npm test`, `npm run build`. The local browser preview uses previously cached query vectors without paid requests; it is not evidence that the new production endpoint is already live.
