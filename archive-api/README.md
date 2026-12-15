# Archive API

Read-only Cloudflare Worker for the verified 120-photo JPEG pilot. The frontend remains on GitHub Pages; its sample configuration must remain active until deployment and the public API check pass.

The Worker serves a complete catalogue at `/catalogue.json` and approved, revisioned media at `/r/<revision>/media/<asset-id>/<kind>`. Kinds are `thumb`, `preview`, `large` and `original`. Original downloads preserve the original bytes and use attachment filenames. GET, HEAD, conditional ETags and single byte ranges are supported. Other methods and arbitrary storage keys have no public route.

All three R2 buckets remain private. A SHA-256-verified publication in private R2 selects the permitted files. The D1 inventory must match that publication before the API serves it. Public catalogue fields exclude recovery paths, backup records and credentials. Recorded calendar dates are used; missing dates remain null. File modification nanoseconds are stored as TEXT in D1 to preserve precision.

## Deploy

The `Deploy archive API` GitHub workflow is manual (`workflow_dispatch`). It runs the API tests, fetches and verifies the private database seed, imports it into the existing D1 database, deploys the Worker, and checks the live catalogue, all image/download headers, CORS, byte ranges and sample download hashes. It prints the verified catalogue URL only after those checks pass. The workflow uses the official Cloudflare action with Wrangler major version 4; the resolved CLI version appears in its log.

Required GitHub Actions secrets are `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The deployment token needs Workers deployment, D1 write and R2 read permissions restricted to the archive's Cloudflare account. The S3 import keys are not deployment credentials and do not belong in GitHub or the frontend. The private publication and seed must be uploaded using the owner-side preparation tool before running the workflow. No additional photos are uploaded by CI.

The configuration names existing EU buckets and the existing D1 database explicitly. No account or bucket provisioning is requested. Start within the Free Worker limits; a Paid upgrade is a separate later decision.

## Validate and connect

Local protocol tests: `node --test archive-api/worker.test.mjs` from the repository root. Actual Cloudflare binding/configuration behaviour still requires the live deployment check.

After the workflow passes, replace only `archiveConfig.catalogueUrl` in `site/archive/config.js` with the printed verified catalogue URL. This publication contains the complete 120-photo pilot subset, not the full 5,270-photo JPEG collection. Keep the 6-column desktop / 3-column mobile layout and date/format filters. No secret is needed by the gallery.

Publication changes require a newly verified manifest, inventory seed and deployment. Keep earlier data and configuration for rollback. Browser-cached media use revisioned immutable URLs; withdrawing a revision does not recall copies already downloaded. This release has no owner write route, AI endpoint or automatic original/source cleanup.
