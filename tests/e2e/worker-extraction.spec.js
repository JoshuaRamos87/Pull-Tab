import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { startTestEnvironment } from '../helpers/test-servers.js';

let env;

test.beforeAll(async () => {
  env = await startTestEnvironment();
});

test.afterAll(async () => {
  await env?.close();
});

async function configureWorker(page, workerUrl) {
  await page.locator('#worker-status-btn').click();
  await expect(page.locator('#worker-modal')).toBeVisible();
  await page.locator('#worker-url-input').fill(workerUrl);
  await page.locator('#worker-save-btn').click();
  await expect(page.locator('#worker-modal')).toBeHidden();
  await expect(page.locator('#worker-status-btn')).toHaveAttribute('data-mode', 'worker');
}

test.describe('Worker Proxy Extraction, Streaming, Download & SSRF', () => {
  test('Worker Settings modal tests connection, saves, persists across reload, and resets', async ({
    page,
  }) => {
    await page.goto(env.appUrl);

    await expect(page.locator('#worker-status-btn')).toHaveAttribute('data-mode', 'direct');
    await page.locator('#worker-status-btn').click();
    await expect(page.locator('#worker-modal')).toBeVisible();

    await page.locator('#worker-url-input').fill(env.workerUrl);
    await page.locator('#worker-test-btn').click();

    await expect(page.locator('#worker-test-status')).toContainText(
      /ok|connected|pull-tab-worker|healthy|1\.0\.0/i,
    );

    await page.locator('#worker-save-btn').click();
    await expect(page.locator('#worker-modal')).toBeHidden();
    await expect(page.locator('#worker-status-btn')).toHaveAttribute('data-mode', 'worker');
    await expect(page.locator('#worker-status-btn')).toContainText(/worker/i);

    await page.reload();
    await expect(page.locator('#worker-status-btn')).toHaveAttribute('data-mode', 'worker');

    await page.locator('#worker-status-btn').click();
    await expect(page.locator('#worker-modal')).toBeVisible();
    await page.locator('#worker-reset-btn').click();
    await expect(page.locator('#worker-status-btn')).toHaveAttribute('data-mode', 'direct');
  });

  test('extracts deduplicated sources, JSON-LD metadata, and probed file sizes from /no-cors-page', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/no-cors-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('#cors-help-banner')).toBeHidden();
    await expect(page.locator('#results-page-title')).toContainText('Multi Video Page');

    const cards = page.locator('[data-testid="video-card"]');
    await expect(cards).toHaveCount(5);

    const allMetaText = await cards.locator('[data-testid="video-meta"]').allTextContents();
    expect(allMetaText.some((m) => /\b\d+(?:\.\d+)?\s*(KB|MB|B)\b/i.test(m))).toBe(true);

    const jsonLdCard = page.locator('[data-testid="video-card"]', { hasText: 'JSON-LD Feature' });
    await expect(jsonLdCard).toHaveCount(1);
    await expect(jsonLdCard.locator('[data-testid="video-meta"]')).toContainText('1:30');

    const copiedUrls = [];
    for (let i = 0; i < 5; i += 1) {
      await cards.nth(i).locator('[data-testid="copy-link-btn"]').click();
      copiedUrls.push(await page.evaluate(() => navigator.clipboard.readText()));
    }

    expect(copiedUrls.sort()).toEqual([
      `${env.targetUrl}/media/clip-1080p.webm`,
      `${env.targetUrl}/media/clip-480p.webm`,
      `${env.targetUrl}/media/jsonld-clip.webm`,
      `${env.targetUrl}/media/og-clip.webm`,
      `${env.targetUrl}/media/script-clip.webm`,
    ]);
  });

  test('downloads non-CORS video byte-for-byte via Worker /api/download', async ({ page }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/no-cors-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();

    const targetCard = page
      .locator('[data-testid="video-card"]', { hasText: 'clip-1080p.webm' })
      .first();
    await expect(targetCard).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      targetCard.locator('[data-testid="download-btn"]').click(),
    ]);

    expect(download.suggestedFilename()).toBe('clip-1080p.webm');
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const downloadedBytes = fs.readFileSync(downloadPath);
    expect(downloadedBytes.equals(env.fixtureBytes)).toBe(true);

    await expect(targetCard.locator('[data-testid="download-progress"]')).toBeVisible();
    await expect(targetCard.locator('[data-testid="download-progress"]')).toContainText(/100%|complete/i);
  });

  test('plays video preview in modal via Worker /api/stream and closes cleanly', async ({ page }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/no-cors-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    const firstCard = page.locator('[data-testid="video-card"]').first();

    await firstCard.locator('[data-testid="preview-btn"]').click();
    await expect(page.locator('#preview-modal')).toBeVisible();

    const videoEl = page.locator('#preview-video');
    await expect(videoEl).toHaveAttribute('src', /\/api\/stream\?/);

    await page.waitForFunction(() => {
      const video = document.getElementById('preview-video');
      return Boolean(video && video.readyState >= 1 && video.videoWidth > 0);
    });

    await page.locator('#preview-close-btn').click();
    await expect(page.locator('#preview-modal')).toBeHidden();

    const clearedState = await page.evaluate(() => {
      const video = document.getElementById('preview-video');
      return {
        paused: video?.paused,
        srcAttr: video?.getAttribute('src'),
      };
    });
    expect(clearedState.paused).toBe(true);
    expect(clearedState.srcAttr || '').toBe('');
  });

  test('expands HLS master playlist variants, copies ffmpeg command, and filters with [data-filter="hls"]', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/hls-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    const hlsCards = page.locator('[data-testid="video-card"][data-video-kind="hls"]');
    await expect(async () => {
      expect(await hlsCards.count()).toBeGreaterThanOrEqual(2);
    }).toPass();

    await expect(page.locator('#results-list')).toContainText('1080p');
    await expect(page.locator('#results-list')).toContainText('480p');

    const firstHlsCard = hlsCards.first();
    await expect(firstHlsCard.locator('[data-testid="download-btn"]')).toHaveText('Save .m3u8');
    const ffmpegBtn = firstHlsCard.locator('[data-testid="copy-ffmpeg-btn"]');
    await expect(ffmpegBtn).toHaveText('Copy ffmpeg');
    await ffmpegBtn.click();
    await expect(ffmpegBtn).toHaveText('Copied');

    const ffmpegCommand = await page.evaluate(() => navigator.clipboard.readText());
    expect(ffmpegCommand).toContain(`-referer '${env.targetUrl}/hls-page'`);
    expect(ffmpegCommand).toMatch(/^ffmpeg -referer '[^']+' -user_agent '[^']+' -i 'https?:\/\/.+\.m3u8' -c copy '.+\.mp4'$/);

    await page.locator('#results-filter-bar [data-filter="video"]').click();
    await expect(page.locator('[data-testid="video-card"]:visible')).toHaveCount(0);

    await page.locator('#results-filter-bar [data-filter="hls"]').click();
    expect(await page.locator('[data-testid="video-card"]:visible').count()).toBeGreaterThanOrEqual(
      2,
    );

    await page.locator('#results-filter-bar [data-filter="all"]').click();
    expect(await page.locator('[data-testid="video-card"]:visible').count()).toBeGreaterThanOrEqual(
      2,
    );
  });

  test('extracts iframe embeds and filters with [data-filter="embed"]', async ({ page }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/embeds-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('#embeds-section')).toBeVisible();

    const embedCards = page.locator('[data-testid="embed-card"]');
    await expect(embedCards).toHaveCount(2);
    await expect(page.locator('#embeds-list')).toContainText(/YouTube/i);
    await expect(page.locator('#embeds-list')).toContainText(/Vimeo/i);

    await page.locator('#results-filter-bar [data-filter="embed"]').click();
    await expect(page.locator('#embeds-section')).toBeVisible();
    await expect(embedCards).toHaveCount(2);

    await page.locator('#results-filter-bar [data-filter="video"]').click();
    await expect(page.locator('#embeds-section')).toBeHidden();
  });

  test('follows 302 redirect /redirect-to-video through worker.js', async ({ page }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/redirect-to-video`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('#results-page-title')).toContainText('Multi Video Page');
    await expect(page.locator('[data-testid="video-card"]')).toHaveCount(5);
  });

  test('default-env worker.js blocks SSRF targets (loopback, metadata, file://)', async ({
    request,
  }) => {
    const healthRes = await request.get(`${env.prodWorkerUrl}/health`);
    expect(healthRes.status()).toBe(200);
    expect(await healthRes.json()).toEqual({
      ok: true,
      service: 'pull-tab-worker',
      version: '1.0.0',
    });

    const loopbackRes = await request.get(
      `${env.prodWorkerUrl}/api/fetch?url=${encodeURIComponent(`${env.targetUrl}/no-cors-page`)}`,
    );
    expect(loopbackRes.status()).toBe(403);
    expect(loopbackRes.headers()['access-control-allow-origin']).toBeTruthy();

    const metadataRes = await request.get(
      `${env.prodWorkerUrl}/api/fetch?url=${encodeURIComponent('http://169.254.169.254/latest/meta-data/')}`,
    );
    expect(metadataRes.status()).toBe(403);
    expect(metadataRes.headers()['access-control-allow-origin']).toBeTruthy();

    const fileRes = await request.get(
      `${env.prodWorkerUrl}/api/fetch?url=${encodeURIComponent('file:///etc/passwd')}`,
    );
    expect(fileRes.status()).toBe(400);
    expect(fileRes.headers()['access-control-allow-origin']).toBeTruthy();
  });

  test('bootstraps Worker URL from config.js and persists explicit reset to Direct Mode across reload', async ({
    page,
  }) => {
    await page.route('**/config.js*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/javascript; charset=utf-8',
        body: `window.PULL_TAB_CONFIG = { workerUrl: ${JSON.stringify(env.workerUrl)} };\n`,
      });
    });

    await page.goto(env.appUrl);
    await expect(page.locator('#worker-status-btn')).toHaveAttribute('data-mode', 'worker');

    await page.locator('#worker-status-btn').click();
    await expect(page.locator('#worker-modal')).toBeVisible();
    await expect(page.locator('#worker-url-input')).toHaveValue(env.workerUrl);

    await page.locator('#worker-reset-btn').click();
    await expect(page.locator('#worker-status-btn')).toHaveAttribute('data-mode', 'direct');
    await page.locator('#worker-close-btn').click();

    await page.reload();
    await expect(page.locator('#worker-status-btn')).toHaveAttribute('data-mode', 'direct');
  });

  test('warns and offers one-click Paste HTML fallback when Worker receives a stub/blocked response', async ({
    page,
  }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    const targetUrl = `${env.targetUrl}/stub-blocked-page`;
    await page.locator('#url-input').fill(targetUrl);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#worker-blocked-banner')).toBeVisible();
    await expect(page.locator('#worker-blocked-text')).toContainText(/4 bytes/i);
    await expect(page.locator('#status-banner')).toHaveAttribute('data-tone', 'warning');

    await page.locator('#worker-blocked-switch-html-btn').click();
    await expect(page.locator('#worker-blocked-banner')).toBeHidden();
    await expect(page.locator('#tab-html')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#html-base-url-input')).toHaveValue(targetUrl);
  });

  test('enforces ALLOWED_ORIGIN on /api/* endpoints via Origin and Referer headers', async ({
    request,
  }) => {
    const allowedOrigin = 'https://joshuaramos87.github.io';
    const targetPageUrl = encodeURIComponent(`${env.targetUrl}/no-cors-page`);
    const targetMediaUrl = encodeURIComponent(`${env.targetUrl}/media/clip-720p.webm`);

    const healthRes = await request.get(`${env.lockedWorkerUrl}/health`);
    expect(healthRes.status()).toBe(200);
    expect(healthRes.headers()['access-control-allow-origin']).toBe(allowedOrigin);
    expect(healthRes.headers()['vary']).toMatch(/Origin/i);

    const noHeadersRes = await request.get(`${env.lockedWorkerUrl}/api/fetch?url=${targetPageUrl}`);
    expect(noHeadersRes.status()).toBe(403);
    expect(noHeadersRes.headers()['access-control-allow-origin']).toBe(allowedOrigin);

    const evilOriginRes = await request.get(`${env.lockedWorkerUrl}/api/fetch?url=${targetPageUrl}`, {
      headers: { Origin: 'https://evil.example' },
    });
    expect(evilOriginRes.status()).toBe(403);
    expect(evilOriginRes.headers()['access-control-allow-origin']).toBe(allowedOrigin);

    const allowedOriginRes = await request.get(`${env.lockedWorkerUrl}/api/fetch?url=${targetPageUrl}`, {
      headers: { Origin: allowedOrigin },
    });
    expect(allowedOriginRes.status()).toBe(200);
    expect(allowedOriginRes.headers()['access-control-allow-origin']).toBe(allowedOrigin);

    const refererStreamRes = await request.get(`${env.lockedWorkerUrl}/api/stream?url=${targetMediaUrl}`, {
      headers: { Referer: `${allowedOrigin}/Pull-Tab/` },
    });
    expect(refererStreamRes.status()).toBe(200);
    expect(refererStreamRes.headers()['access-control-allow-origin']).toBe(allowedOrigin);

    const evilOptionsRes = await request.fetch(`${env.lockedWorkerUrl}/api/fetch`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    });
    expect(evilOptionsRes.status()).toBe(403);

    const okOptionsRes = await request.fetch(`${env.lockedWorkerUrl}/api/fetch`, {
      method: 'OPTIONS',
      headers: { Origin: allowedOrigin },
    });
    expect(okOptionsRes.status()).toBe(204);
    expect(okOptionsRes.headers()['access-control-allow-origin']).toBe(allowedOrigin);
  });

  test('forwards Referer and cross-origin Origin on /api/fetch for hotlink-protected HLS playlists and blocks SSRF referers', async ({
    page,
    request,
  }) => {
    const ssrfRefererRes = await request.get(
      `${env.prodWorkerUrl}/api/fetch?url=${encodeURIComponent('https://example.com/')}&referer=${encodeURIComponent('http://127.0.0.1:1234/')}`,
    );
    expect(ssrfRefererRes.status()).toBe(403);

    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/hotlink-hls-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    const hlsCards = page.locator('[data-testid="video-card"][data-video-kind="hls"]');
    await expect(async () => {
      expect(await hlsCards.count()).toBeGreaterThanOrEqual(2);
    }).toPass();

    await expect(page.locator('#results-list')).toContainText('720p');
    await expect(page.locator('#results-list')).toContainText('480p');
  });

  test('scans third-party iframe embeds with parent Referer via Scan Embed button', async ({
    page,
  }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/scan-embed-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('[data-testid="embed-card"]')).toHaveCount(1);
    const scanBtn = page.locator('[data-testid="scan-embed-btn"]');
    await expect(scanBtn).toBeVisible();

    await scanBtn.click();

    await expect(page.locator('#url-input')).toHaveValue(`${env.cdnUrl}/embed/player`);
    await expect(page.locator('#results-page-title')).toContainText('Embedded Player');
    await expect(page.locator('[data-testid="video-card"]')).toHaveCount(1);
    await expect(page.locator('#results-list')).toContainText('/embed/clip.webm');
    await expect(page.locator('[data-testid="video-meta"]').first()).toContainText('KB');
  });

  test('asynchronously expands hotlink-protected HLS variants from Paste HTML Source using Base URL as Referer', async ({
    page,
  }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#tab-html').click();
    await page.locator('#html-base-url-input').fill(`${env.targetUrl}/hotlink-hls-page`);
    await page.locator('#html-source-input').fill(`<!DOCTYPE html>
<html>
  <head><title>Pasted Hotlink HLS</title></head>
  <body>
    <video controls>
      <source src="${env.cdnUrl}/hotlink/master.m3u8" type="application/vnd.apple.mpegurl">
    </video>
  </body>
</html>`);

    await page.locator('#extract-html-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('#results-page-title')).toContainText('Pasted Hotlink HLS');
    const hlsCards = page.locator('[data-testid="video-card"][data-video-kind="hls"]');
    await expect(async () => {
      expect(await hlsCards.count()).toBeGreaterThanOrEqual(2);
    }).toPass();

    await expect(page.locator('#results-list')).toContainText('720p');
    await expect(page.locator('#results-list')).toContainText('480p');
  });

  test('extracts MPEG-DASH (.mpd) variants, filters via DASH chip, and copies header-aware ffmpeg command', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/dash-page`);
    await page.locator('#extract-btn').click();

    const dashCards = page.locator('[data-testid="video-card"][data-video-kind="dash"]');
    await expect(async () => {
      expect(await dashCards.count()).toBeGreaterThanOrEqual(2);
    }).toPass();

    await expect(page.locator('#results-list')).toContainText('1080p');
    await expect(page.locator('#results-list')).toContainText('720p');
    await expect(dashCards.first().locator('[data-testid="download-btn"]')).toContainText('Save .mpd');

    await page.locator('#results-filter-bar [data-filter="hls"]').click();
    await expect(page.locator('#empty-results')).toBeVisible();

    await page.locator('#results-filter-bar [data-filter="dash"]').click();
    await expect(dashCards.first()).toBeVisible();

    const dashFfmpegBtn = dashCards.first().locator('[data-testid="copy-ffmpeg-btn"]');
    await dashFfmpegBtn.click();
    await expect(dashFfmpegBtn).toHaveText('Copied');
    const ffmpegCmd = await page.evaluate(() => navigator.clipboard.readText());
    expect(ffmpegCmd).toContain(`-referer '${env.targetUrl}/dash-page'`);
    expect(ffmpegCmd).toContain(`-i '${env.targetUrl}/media/manifest.mpd'`);
  });

  test('probes extensionless media URL before manifest expansion and expands HLS variants', async ({
    page,
  }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/extensionless-hls-page`);
    await page.locator('#extract-btn').click();

    const hlsCards = page.locator('[data-testid="video-card"][data-video-kind="hls"]');
    await expect(async () => {
      expect(await hlsCards.count()).toBeGreaterThanOrEqual(2);
    }).toPass();

    await expect(page.locator('#results-list')).toContainText('1080p');
    await expect(page.locator('#results-list')).toContainText('480p');
  });

  test('detects DRM in DASH and HLS manifests, shows badge, and disables downloads', async ({
    page,
  }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/dash-drm-page`);
    await page.locator('#extract-btn').click();

    const dashDrmBadge = page.locator('[data-testid="drm-badge"]').first();
    await expect(dashDrmBadge).toBeVisible();
    await expect(dashDrmBadge).toContainText(/Widevine/i);
    await expect(page.locator('[data-testid="download-btn"]').first()).toBeDisabled();
    await expect(page.locator('[data-testid="download-btn"]').first()).toContainText('DRM Protected');
    await expect(page.locator('[data-testid="preview-btn"]').first()).toBeDisabled();
    await expect(page.locator('[data-testid="copy-link-btn"]').first()).toBeEnabled();

    await page.locator('#url-input').fill(`${env.targetUrl}/hls-drm-page`);
    await page.locator('#extract-btn').click();

    const hlsDrmBadge = page.locator('[data-testid="drm-badge"]').first();
    await expect(hlsDrmBadge).toBeVisible();
    await expect(hlsDrmBadge).toContainText(/FairPlay|SAMPLE-AES/i);
    await expect(page.locator('[data-testid="download-btn"]').first()).toBeDisabled();
    await expect(page.locator('[data-testid="preview-btn"]').first()).toBeDisabled();
  });

  test('shows Try Direct Download and Copy yt-dlp recovery UI when Worker hits upstream 403', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/ip-locked-page`);
    await page.locator('#extract-btn').click();

    const card = page.locator('[data-testid="video-card"]').first();
    await expect(card).toBeVisible();
    await card.locator('[data-testid="download-btn"]').click();

    await expect(card.locator('[data-testid="download-progress"]')).toContainText(/403/);
    const directFallback = card.locator('[data-testid="direct-download-fallback"]');
    await expect(directFallback).toBeVisible();
    await expect(directFallback).toHaveAttribute('href', `${env.targetUrl}/media/ip-locked.webm`);

    const copyYtdlpBtn = card.locator('[data-testid="copy-ytdlp-btn"]');
    await copyYtdlpBtn.click();
    await expect(copyYtdlpBtn).toHaveText('Copied');
    const ytdlpCmd = await page.evaluate(() => navigator.clipboard.readText());
    expect(ytdlpCmd).toContain(`--referer '${env.targetUrl}/ip-locked-page'`);
    expect(ytdlpCmd).toContain(`${env.targetUrl}/media/ip-locked.webm`);
  });

  test('streams large files via showSaveFilePicker or direct Worker anchor fallback', async ({
    page,
  }) => {
    await page.goto(env.appUrl);
    const clipUrl = `${env.targetUrl}/media/clip-720p.webm`;
    const expectedSize = fs.statSync(new URL('../fixtures/sample.webm', import.meta.url)).size;

    const result = await page.evaluate(
      async ({ workerUrl, url, sizeBytes }) => {
        const { PullTabClient } = await import('/js/client.js');
        const client = new PullTabClient({ workerUrl });
        const itemWithSize = {
          url,
          kind: 'video',
          format: 'webm',
          filename: 'large-test.webm',
          sizeBytes,
        };
        const itemWithoutSize = {
          url,
          kind: 'video',
          format: 'webm',
          filename: 'large-unknown.webm',
        };

        let writtenBytes = 0;
        let closed = false;
        window.showSaveFilePicker = async () => ({
          createWritable: async () => ({
            write: async (chunk) => {
              writtenBytes += chunk.byteLength;
            },
            close: async () => {
              closed = true;
            },
            abort: async () => {},
          }),
        });

        const diskOutcome = await client.downloadVideo(itemWithSize, {
          referer: url,
          largeFileThresholdBytes: 1024,
        });

        delete window.showSaveFilePicker;

        let capturedAnchor = null;
        const origClick = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          capturedAnchor = {
            href: this.href,
            rel: this.rel,
            download: this.download,
          };
        };

        try {
          const directOutcome = await client.downloadVideo(itemWithSize, {
            referer: url,
            largeFileThresholdBytes: 1024,
          });
          const unknownSizeOutcome = await client.downloadVideo(itemWithoutSize, {
            referer: url,
            largeFileThresholdBytes: 1024,
          });
          return {
            diskOutcome,
            writtenBytes,
            closed,
            directOutcome,
            unknownSizeOutcome,
            capturedAnchor,
          };
        } finally {
          HTMLAnchorElement.prototype.click = origClick;
        }
      },
      { workerUrl: env.workerUrl, url: clipUrl, sizeBytes: expectedSize },
    );

    expect(result.diskOutcome.streamedToDisk).toBe(true);
    expect(result.closed).toBe(true);
    expect(result.writtenBytes).toBe(expectedSize);

    expect(result.directOutcome.streamedDirect).toBe(true);
    expect(result.unknownSizeOutcome.streamedDirect).toBe(true);
    expect(result.capturedAnchor.href).toContain('/api/download?');
    expect(result.capturedAnchor.href).toContain(encodeURIComponent(clipUrl));
    expect(result.capturedAnchor.rel).not.toContain('noreferrer');
  });

  test('bypasses Worker HTTP 410 for Preview and CORS downloads via no-referrer direct fallback, and renders 410 recovery UI when blocked', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    // 1) Preview retries direct URL with no-referrer when Worker /api/stream hits HTTP 410
    await page.locator('#url-input').fill(`${env.targetUrl}/ip-locked-410-preview-page`);
    await page.locator('#extract-btn').click();

    const previewCard = page.locator('[data-testid="video-card"]').first();
    await expect(previewCard).toBeVisible();
    await previewCard.locator('[data-testid="preview-btn"]').click();
    await expect(page.locator('#preview-modal')).toBeVisible();

    await expect(async () => {
      const state = await page.evaluate(() => {
        const v = document.getElementById('preview-video');
        return {
          readyState: v.readyState,
          videoWidth: v.videoWidth,
          stage: v.dataset.fallbackStage,
        };
      });
      expect(state.stage).toBe('direct-no-ref');
      expect(state.readyState).toBeGreaterThanOrEqual(2);
      expect(state.videoWidth).toBeGreaterThan(0);
    }).toPass();

    await expect(page.locator('#preview-note')).toContainText(/bypassed Worker proxy/i);
    await page.locator('#preview-close-btn').click();
    await expect(page.locator('#preview-modal')).toBeHidden();

    // 2) Download automatically falls back to direct no-referrer fetch when CORS allows it
    await page.locator('#url-input').fill(`${env.targetUrl}/ip-locked-410-cors-page`);
    await page.locator('#extract-btn').click();

    const corsCard = page.locator('[data-testid="video-card"]').first();
    await expect(corsCard).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      corsCard.locator('[data-testid="download-btn"]').click(),
    ]);
    const downloadPath = await download.path();
    const expectedSize = fs.statSync(new URL('../fixtures/sample.webm', import.meta.url)).size;
    expect(fs.statSync(downloadPath).size).toBe(expectedSize);
    await expect(corsCard.locator('[data-testid="download-progress"]')).toContainText(
      /Downloaded directly from browser/i,
    );

    // 3) Strict HTTP 410 without CORS renders 410 recovery actions (direct no-referrer + Open Source Page + Copy yt-dlp)
    await page.locator('#url-input').fill(`${env.targetUrl}/ip-locked-410-page`);
    await page.locator('#extract-btn').click();

    const strictCard = page.locator('[data-testid="video-card"]').first();
    await expect(strictCard).toBeVisible();
    await strictCard.locator('[data-testid="download-btn"]').click();

    await expect(strictCard.locator('[data-testid="download-progress"]')).toContainText(/410/);

    const directFallback = strictCard.locator('[data-testid="direct-download-fallback"]');
    await expect(directFallback).toBeVisible();
    await expect(directFallback).toHaveAttribute('href', `${env.targetUrl}/media/ip-locked-410.webm`);
    await expect(directFallback).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(directFallback).toHaveAttribute('referrerpolicy', 'no-referrer');

    const sourceLink = strictCard.locator('[data-testid="reopen-source-page"]');
    await expect(sourceLink).toBeVisible();
    await expect(sourceLink).toHaveAttribute('href', `${env.targetUrl}/ip-locked-410-page`);

    const copyYtdlpBtn = strictCard.locator('[data-testid="copy-ytdlp-btn"]');
    await copyYtdlpBtn.click();
    await expect(copyYtdlpBtn).toHaveText('Copied');
    const ytdlpCmd = await page.evaluate(() => navigator.clipboard.readText());
    expect(ytdlpCmd).toContain(`--referer '${env.targetUrl}/ip-locked-410-page'`);
    expect(ytdlpCmd).toContain(`${env.targetUrl}/media/ip-locked-410.webm`);
  });
});
