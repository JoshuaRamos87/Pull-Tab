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

test.describe('Static Extraction & Direct Mode', () => {
  test('renders initial UI, supports paste/clear URL tools, and persists theme toggle across reload', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);

    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('#extract-form')).toBeVisible();
    await expect(page.locator('#url-input')).toBeVisible();
    await expect(page.locator('#extract-btn')).toBeVisible();
    await expect(page.locator('#worker-status-btn')).toBeVisible();
    await expect(page.locator('#history-toggle-btn')).toBeVisible();
    await expect(page.locator('#theme-toggle-btn')).toBeVisible();

    await expect(page.locator('#tab-url')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#html-form')).toBeHidden();
    await expect(page.locator('#results-section')).toBeHidden();

    const sampleClipUrl = `${env.targetUrl}/media/clip-720p.webm`;
    await page.evaluate((text) => navigator.clipboard.writeText(text), sampleClipUrl);
    await page.locator('#paste-btn').click();
    await expect(page.locator('#url-input')).toHaveValue(sampleClipUrl);

    await page.locator('#clear-url-btn').click();
    await expect(page.locator('#url-input')).toHaveValue('');

    const htmlEl = page.locator('html');
    const initialTheme = await htmlEl.getAttribute('data-theme');
    expect(['light', 'dark']).toContain(initialTheme);

    const expectedTheme = initialTheme === 'dark' ? 'light' : 'dark';
    await page.locator('#theme-toggle-btn').click();
    await expect(htmlEl).toHaveAttribute('data-theme', expectedTheme);

    await page.reload();
    await expect(htmlEl).toHaveAttribute('data-theme', expectedTheme);
  });

  test('extracts and downloads a direct video URL without Worker configured', async ({ page }) => {
    await page.goto(env.appUrl);

    const directMediaUrl = `${env.targetUrl}/media/clip-720p.webm`;
    await page.locator('#url-input').fill(directMediaUrl);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('#cors-help-banner')).toBeHidden();

    const cards = page.locator('[data-testid="video-card"]');
    await expect(cards).toHaveCount(1);

    const card = cards.first();
    await expect(card).toHaveAttribute('data-video-kind', 'video');
    await expect(card).toHaveAttribute('data-video-format', 'webm');
    await expect(card.locator('[data-testid="video-title"]')).toContainText(/clip-720p/i);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      card.locator('[data-testid="download-btn"]').click(),
    ]);

    expect(download.suggestedFilename()).toMatch(/clip-720p\.webm$/i);
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const downloadedBytes = fs.readFileSync(downloadPath);
    expect(downloadedBytes.equals(env.fixtureBytes)).toBe(true);
  });

  test('extracts and downloads from CORS-enabled page in Direct Mode', async ({ page }) => {
    await page.goto(env.appUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/cors-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('#cors-help-banner')).toBeHidden();
    await expect(page.locator('#results-page-title')).toContainText('CORS Demo Video');

    const cards = page.locator('[data-testid="video-card"]');
    await expect(cards).toHaveCount(1);

    const card = cards.first();
    await expect(card).toHaveAttribute('data-video-format', 'webm');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      card.locator('[data-testid="download-btn"]').click(),
    ]);

    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const downloadedBytes = fs.readFileSync(downloadPath);
    expect(downloadedBytes.equals(env.fixtureBytes)).toBe(true);
  });

  test('shows CORS help banner on CORS-blocked page with Worker & HTML fallback actions', async ({ page }) => {
    await page.goto(env.appUrl);

    const blockedUrl = `${env.targetUrl}/no-cors-page`;
    await page.locator('#url-input').fill(blockedUrl);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#cors-help-banner')).toBeVisible();
    await expect(page.locator('#cors-open-worker-btn')).toBeVisible();
    await expect(page.locator('#cors-switch-html-btn')).toBeVisible();

    await page.locator('#cors-open-worker-btn').click();
    await expect(page.locator('#worker-modal')).toBeVisible();

    await page.locator('#worker-close-btn').click();
    await expect(page.locator('#worker-modal')).toBeHidden();

    await page.locator('#cors-switch-html-btn').click();
    await expect(page.locator('#html-form')).toBeVisible();
    await expect(page.locator('#extract-form')).toBeHidden();
    await expect(page.locator('#html-base-url-input')).toHaveValue(blockedUrl);
  });

  test('Paste HTML Source fallback resolves relative <video> and <source> URLs against base URL', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);

    await page.locator('#tab-html').click();
    await expect(page.locator('#html-form')).toBeVisible();

    await page.locator('#html-base-url-input').fill(`${env.targetUrl}/watch/demo.html`);
    await page.locator('#html-source-input').fill(`<!DOCTYPE html>
<html>
  <head><title>Pasted HTML Demo</title></head>
  <body>
    <video poster="../poster.svg" controls>
      <source src="../media/clip-720p.webm" type="video/webm">
      <source src="/media/clip-480p.webm" type="video/webm">
    </video>
  </body>
</html>`);

    await page.locator('#extract-html-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('#results-page-title')).toContainText('Pasted HTML Demo');

    const cards = page.locator('[data-testid="video-card"]');
    await expect(cards).toHaveCount(2);

    const copiedUrls = [];
    for (let i = 0; i < 2; i += 1) {
      await cards.nth(i).locator('[data-testid="copy-link-btn"]').click();
      copiedUrls.push(await page.evaluate(() => navigator.clipboard.readText()));
    }

    expect(copiedUrls.sort()).toEqual([
      `${env.targetUrl}/media/clip-480p.webm`,
      `${env.targetUrl}/media/clip-720p.webm`,
    ]);
  });

  test('Paste HTML extracts trailing-slash URLs and JSON data-setup configs, and Copy ffmpeg adapts headers to Base URL', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);

    await page.locator('#tab-html').click();
    await page.locator('#html-source-input').fill(`<!DOCTYPE html>
<html>
  <head><title>Player Config Demo</title></head>
  <body>
    <video data-setup='{"sources":[{"src":"https://cdn.example/clip-1080p.mp4/?token=1","type":"video/mp4","label":"1080p"}]}'></video>
    <video>
      <source src="https://cdn.example/master.m3u8" type="application/vnd.apple.mpegurl">
    </video>
  </body>
</html>`);

    await page.locator('#extract-html-btn').click();
    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('[data-testid="video-card"]')).toHaveCount(2);
    await expect(page.locator('#results-list')).toContainText('https://cdn.example/clip-1080p.mp4/?token=1');

    const ffmpegBtn = page.locator('[data-testid="copy-ffmpeg-btn"]').first();
    await ffmpegBtn.click();
    await expect(ffmpegBtn).toHaveText('Copied');
    const cmdWithoutReferer = await page.evaluate(() => navigator.clipboard.readText());
    expect(cmdWithoutReferer).toMatch(/^ffmpeg -i 'https:\/\/cdn\.example\/master\.m3u8' -c copy '.+\.mp4'$/);

    const prevFfmpegBtn = await ffmpegBtn.elementHandle();
    await page.locator('#tab-html').click();
    await page.locator('#html-base-url-input').fill('https://site.example/watch/123');
    await page.locator('#extract-html-btn').click();
    await page.waitForFunction((el) => !el.isConnected, prevFfmpegBtn);
    await expect(page.locator('#extract-html-btn')).toBeEnabled();
    await expect(ffmpegBtn).toHaveText('Copy ffmpeg');

    await ffmpegBtn.click();
    await expect(ffmpegBtn).toHaveText('Copied');
    const cmdWithReferer = await page.evaluate(() => navigator.clipboard.readText());
    expect(cmdWithReferer).toContain("-referer 'https://site.example/watch/123'");
    expect(cmdWithReferer).toMatch(/^ffmpeg -referer 'https:\/\/site\.example\/watch\/123' -user_agent '[^']+' -i 'https:\/\/cdn\.example\/master\.m3u8' -c copy '.+\.mp4'$/);
  });

  test('recognizes explicit extensionless CDN query hints while rejecting generic type=video params', async ({
    page,
  }) => {
    await page.goto(env.appUrl);

    const checks = await page.evaluate(async () => {
      const { isDirectMediaUrl } = await import('/js/extractor.js');
      return {
        mimeMp4: isDirectMediaUrl('https://cdn.example/stream?mime=video/mp4'),
        fileHls: isDirectMediaUrl('https://cdn.example/get?file=demo.m3u8'),
        formatMpd: isDirectMediaUrl('https://cdn.example/manifest?format=mpd'),
        genericPage: isDirectMediaUrl('https://site.example/watch?type=video'),
      };
    });

    expect(checks.mimeMp4.isMedia).toBe(true);
    expect(checks.mimeMp4.format).toBe('mp4');
    expect(checks.fileHls.isMedia).toBe(true);
    expect(checks.fileHls.kind).toBe('hls');
    expect(checks.formatMpd.isMedia).toBe(true);
    expect(checks.formatMpd.kind).toBe('dash');
    expect(checks.genericPage.isMedia).toBe(false);

    await page.locator('#tab-html').click();
    await page
      .locator('#html-source-input')
      .fill('<video src="https://cdn.example/clip?mime=video/mp4"></video>');
    await page.locator('#extract-html-btn').click();

    await expect(page.locator('[data-testid="video-card"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="video-card"]')).toContainText('https://cdn.example/clip?mime=video/mp4');
  });
});
