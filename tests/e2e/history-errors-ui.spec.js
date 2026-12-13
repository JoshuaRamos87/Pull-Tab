import { test, expect } from '@playwright/test';
import { APP_VERSION } from '../../js/version.js';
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

test.describe('History, Error States, Clipboard, XSS & Mobile Layout', () => {
  test('displays validation error for invalid URL', async ({ page }) => {
    await page.goto(env.appUrl);

    await page.locator('#url-input').fill('not-a-url');
    await page.locator('#extract-btn').click();

    await expect(page.locator('#status-banner')).toBeVisible();
    await expect(page.locator('#status-banner')).toContainText(/invalid|valid.*url|http/i);
    await expect(page.locator('#cors-help-banner')).toBeHidden();
  });

  test('displays HTTP 404 error when target returns 404', async ({ page }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/404-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#status-banner')).toBeVisible();
    await expect(page.locator('#status-banner')).toContainText(/404/);
  });

  test('displays #empty-results when page contains no videos or embeds', async ({ page }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/empty-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('#empty-results')).toBeVisible();
    await expect(page.locator('[data-testid="video-card"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="embed-card"]')).toHaveCount(0);
  });

  test('Copy Link button copies normalized video URL to clipboard', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/cors-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();
    const copyBtn = page.locator('[data-testid="copy-link-btn"]').first();
    await copyBtn.click();

    await expect(copyBtn).toContainText(/copied/i);
    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toBe(`${env.targetUrl}/media/clip-720p.webm`);
  });

  test('persists history across reload, filters via search, reruns, deletes item, and clears all', async ({
    page,
  }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/cors-page`);
    await page.locator('#extract-btn').click();
    await expect(page.locator('#results-page-title')).toContainText('CORS Demo Video');

    await page.locator('#url-input').fill(`${env.targetUrl}/hls-page`);
    await page.locator('#extract-btn').click();
    await expect(
      page.locator('[data-testid="video-card"][data-video-kind="hls"]').first(),
    ).toBeVisible();

    await page.reload();

    await page.locator('#history-toggle-btn').click();
    await expect(page.locator('#history-drawer')).toBeVisible();

    const historyItems = page.locator('[data-testid="history-item"]');
    await expect(historyItems).toHaveCount(2);

    await page.locator('#history-search-input').fill('hls-page');
    await expect(historyItems).toHaveCount(1);
    await expect(historyItems.first()).toContainText('hls-page');

    await page.locator('#history-search-input').fill('');
    await expect(historyItems).toHaveCount(2);

    const corsHistoryItem = historyItems.filter({ hasText: 'cors-page' }).first();
    await corsHistoryItem.locator('[data-testid="history-rerun-btn"]').click();

    await expect(page.locator('#history-drawer')).toBeHidden();
    await expect(page.locator('#url-input')).toHaveValue(`${env.targetUrl}/cors-page`);
    await expect(page.locator('#results-page-title')).toContainText('CORS Demo Video');

    await page.locator('#history-toggle-btn').click();
    await expect(page.locator('#history-drawer')).toBeVisible();
    await historyItems.first().locator('[data-testid="history-delete-btn"]').click();
    await expect(historyItems).toHaveCount(1);

    await page.locator('#history-clear-btn').click();
    await expect(historyItems).toHaveCount(0);

    await page.reload();
    await page.locator('#history-toggle-btn').click();
    await expect(page.locator('#history-drawer')).toBeVisible();
    await expect(historyItems).toHaveCount(0);
  });

  test('neutralizes XSS payloads on /xss-page and renders strictly as plain text', async ({
    page,
  }) => {
    await page.goto(env.appUrl);
    await configureWorker(page, env.workerUrl);

    await page.locator('#url-input').fill(`${env.targetUrl}/xss-page`);
    await page.locator('#extract-btn').click();

    await expect(page.locator('#results-section')).toBeVisible();

    const xssFlag = await page.evaluate(() => window.__xss);
    expect(xssFlag).toBeUndefined();

    await expect(page.locator('#results-page-title')).toContainText(
      '<img src=x onerror="window.__xss=1">',
    );
    await expect(page.locator('#results-page-title img')).toHaveCount(0);
    await expect(
      page.locator(
        '#results-section img[src="x"], #results-section script, #results-section svg[onload], #results-section a[href^="javascript:"]',
      ),
    ).toHaveCount(0);
  });

  test('renders cleanly at 375x812 mobile viewport with zero horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(env.appUrl);

    const initialOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(initialOverflow).toBe(true);

    await page.locator('#url-input').fill(`${env.targetUrl}/cors-page`);
    await page.locator('#extract-btn').click();
    await expect(page.locator('#results-section')).toBeVisible();

    const resultsOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    );
    expect(resultsOverflow).toBe(true);
  });

  test('displays app version and detects CSS sync vs stale stylesheet', async ({ page }) => {
    await page.goto(env.appUrl);

    const headerBadge = page.locator('[data-testid="header-version"]');
    const footerBadge = page.locator('[data-testid="app-version"]');

    const expectedVersionLabel = `v${APP_VERSION}`;
    await expect(headerBadge).toContainText(expectedVersionLabel);
    await expect(footerBadge).toHaveAttribute('data-css-sync', 'ok');
    await expect(footerBadge).toContainText(expectedVersionLabel);
    await expect(footerBadge).toContainText('CSS ok');

    await page.route('**/css/styles.css*', async (route) => {
      const response = await route.fetch();
      const text = await response.text();
      await route.fulfill({
        status: response.status(),
        headers: response.headers(),
        body: text.replace(/--pulltab-css-version:\s*"[^"]+"/, '--pulltab-css-version: "1.0.0"'),
      });
    });

    await page.reload();
    await expect(footerBadge).toHaveAttribute('data-css-sync', 'stale');
    await expect(footerBadge).toContainText(/CSS stale/i);
  });
});
