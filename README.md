# Pull-Tab

Pull-Tab is a zero-build, static web utility for inspecting publicly accessible web pages, HTML5 `<video>` tags, OpenGraph/JSON-LD metadata, HLS (`.m3u8`), and MPEG-DASH (`.mpd`) manifests to preview and download public media streams.

> **Scope:** Pull-Tab works only with publicly accessible HTML5 media and streams. It automatically flags DRM-protected streams and disables downloads on them rather than circumventing DRM, paywalls, or authentication.

The app footer and header display the active version (`v1.2.0`) alongside a CSS sync check (`CSS ok` / `CSS stale`) so cached assets are immediately visible after a deploy.

## Static Frontend Hosting

Because the frontend uses plain HTML5, CSS, and browser-native ES Modules with no build step, you can host the repository root directly on any static host:

- **GitHub Pages:** Push the repository to GitHub and enable **Settings → Pages → Deploy from a branch** targeting the root (`/`).
- **Cloudflare Pages:** Connect the repository with no build command and `/` as the build output directory.

In Direct Mode (without a Worker), Pull-Tab can analyze direct media URLs and CORS-enabled pages straight from the browser.

## Paste-HTML Fallback & 1-Tap Bookmarklet

When a website blocks cross-origin browser requests (`CORS`) or blocks Cloudflare Worker IPs, you can extract videos directly from your browser tab:

- **1-Tap Bookmarklet:** Open **1-Tap Bookmarklet** in Pull-Tab's footer or Paste HTML tab. On desktop, drag the **Pull-Tab** button to your bookmarks bar. On mobile Chrome/Brave, choose your preferred popup-blocked fallback (auto same-tab navigation or floating action bar for Brave Shields), copy the bookmarklet code, save it as a bookmark named `Pull-Tab`, and run it from the address bar on any video page to send the page HTML straight into Pull-Tab.
- **Manual Paste HTML:** Open the target page (`View Source` / `view-source:` on mobile / DevTools), paste the HTML into **Paste HTML** (with an optional Base URL to resolve relative paths), and click extract.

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
