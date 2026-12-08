# Pull-Tab

Pull-Tab is a zero-build, static web utility for inspecting publicly accessible web pages, HTML5 `<video>` tags, OpenGraph/JSON-LD metadata, and HLS (`.m3u8`) manifests to preview and download public media streams.

> **Scope:** Pull-Tab works only with publicly accessible HTML5 media and streams. It does not circumvent DRM, paywalls, or authentication.

## Static Frontend Hosting

Because the frontend uses plain HTML5, CSS, and browser-native ES Modules with no build step, you can host the repository root directly on any static host:

- **GitHub Pages:** Push the repository to GitHub and enable **Settings → Pages → Deploy from a branch** targeting the root (`/`).
- **Cloudflare Pages:** Connect the repository with no build command and `/` as the build output directory.

In Direct Mode (without a Worker), Pull-Tab can analyze direct media URLs and CORS-enabled pages straight from the browser.

## Paste-HTML Fallback

When a website blocks cross-origin browser requests (`CORS`) and no Worker is configured, switch to the **Paste HTML** tab in Pull-Tab:

1. Open the target page in your browser and copy its page source (`View Source` / DevTools).
2. Paste the HTML into **Paste HTML** (with an optional Base URL to resolve relative media paths) and click extract.

## Optional Cloudflare Worker Relay

To inspect cross-origin pages, probe media file sizes, stream previews, and proxy downloads with `Content-Disposition: attachment`, deploy `worker.js` using Wrangler:

```bash
npx wrangler deploy
```

Once deployed, open **Worker** in Pull-Tab's top bar, paste your Worker URL (e.g. `https://pull-tab-worker.<subdomain>.workers.dev`), test the connection (`/health`), and save. You can also preconfigure it via query parameter (`?worker=https://...`) or by setting `workerUrl` in `config.js`.

To restrict CORS to your static site origin, set `ALLOWED_ORIGIN` in `wrangler.toml` under `[vars]`. Never enable `ALLOW_LOCAL_TARGETS` in production; it exists solely for local E2E testing and disables the SSRF guard for private/loopback addresses.

## CI/CD (GitHub Actions)

The workflow at `.github/workflows/deploy.yml` runs the Playwright E2E acceptance suite on pull requests and pushes to `main`/`master`, then automatically deploys both the static frontend to GitHub Pages (`deploy-pages`) and `worker.js` to Cloudflare Workers (`deploy-worker`) via `cloudflare/wrangler-action@v3` when tests pass on push.

Configure these repository secrets under **GitHub → Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` — Cloudflare API token created with the **Edit Cloudflare Workers** template.
- `CLOUDFLARE_ACCOUNT_ID` — Your Cloudflare Account ID from the **Workers & Pages** dashboard.

## Running E2E Tests

Install dev dependencies (`@playwright/test`) and run the Playwright acceptance suite:

```bash
npm install
npm test
```

Playwright uses the installed Google Chrome binary when present (`/usr/bin/google-chrome`, or override via `CHROME_PATH`).
