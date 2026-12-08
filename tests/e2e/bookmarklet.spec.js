import { test, expect } from '@playwright/test';
import { startTestEnvironment } from '../helpers/test-servers.js';

let env;

test.beforeAll(async () => {
  env = await startTestEnvironment();
});

test.afterAll(async () => {
  await env?.close();
});

function encodeHashPayload(obj) {
  const bytes = Buffer.from(JSON.stringify(obj), 'utf8');
  return bytes
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

test.describe('1-Tap Bookmarklet (Desktop & Mobile)', () => {
  test('opens modal from triggers, builds safe javascript: URL without # or %, copies code, and closes on Escape', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);

    await page.locator('#footer-bookmarklet-btn').click();
    await expect(page.locator('#bookmarklet-modal')).toBeVisible();

    const dragHref = await page.locator('#bookmarklet-drag-link').getAttribute('href');
    const previewCode = await page.locator('#bookmarklet-code-preview').inputValue();

    expect(dragHref).toBeTruthy();
    expect(dragHref.startsWith('javascript:')).toBe(true);
    expect(previewCode).toBe(dragHref);
    expect(previewCode).not.toContain('#');
    expect(previewCode).not.toContain('%');

    await page.locator('#bookmarklet-copy-btn').click();
    await expect(page.locator('#bookmarklet-copy-btn')).toHaveText(/Copied/i);

    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText).toBe(previewCode);

    await page.keyboard.press('Escape');
    await expect(page.locator('#bookmarklet-modal')).toBeHidden();

    await page.locator('#tab-html').click();
    await page.locator('#open-bookmarklet-btn').click();
    await expect(page.locator('#bookmarklet-modal')).toBeVisible();
    await page.locator('#bookmarklet-close-btn').click();
    await expect(page.locator('#bookmarklet-modal')).toBeHidden();
  });

  test('executes bookmarklet on cross-origin /no-cors-page and auto-extracts videos via postMessage', async ({
    page,
    context,
  }) => {
    await page.goto(env.appUrl);
    await page.locator('#footer-bookmarklet-btn').click();
    const bookmarkletCode = await page.locator('#bookmarklet-code-preview').inputValue();
    expect(bookmarkletCode.startsWith('javascript:')).toBe(true);
    const scriptBody = bookmarkletCode.slice('javascript:'.length);

    const targetPage = await context.newPage();
    await targetPage.goto(`${env.targetUrl}/no-cors-page`);

    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      targetPage.evaluate((code) => {
        const btn = document.createElement('button');
        btn.id = 'run-bm-test';
        btn.type = 'button';
        btn.textContent = 'Run';
        btn.addEventListener('click', () => {
          new Function(code)();
        });
        document.body.appendChild(btn);
        btn.click();
      }, scriptBody),
    ]);

    await popup.waitForLoadState('domcontentloaded');
    await expect(popup.locator('#results-section')).toBeVisible();
    await expect(popup.locator('#results-page-title')).toContainText('Multi Video Page');
    await expect(popup.locator('[data-testid="video-card"]')).toHaveCount(5);
    await expect(popup.locator('#status-banner')).toContainText(/Bookmarklet/i);
    expect(popup.url()).not.toContain('#bookmarklet');
  });

  test('extracts via #bookmarklet-data= hash fallback without opener and neutralizes XSS payloads', async ({
    page,
  }) => {
    const encoded = encodeHashPayload({
      u: `${env.targetUrl}/no-cors-page`,
      h: `<!DOCTYPE html>
<html>
<head>
  <title><img src=x onerror="window.__xss=1">Bookmarklet XSS Safe</title>
</head>
<body>
  <video poster="/poster.svg">
    <source src="/media/clip-720p.webm" type="video/webm">
  </video>
</body>
</html>`,
    });

    await page.goto(`${env.appUrl}#bookmarklet-data=${encoded}`);

    await expect(page.locator('#results-section')).toBeVisible();
    await expect(page.locator('[data-testid="video-card"]')).toHaveCount(1);
    await expect(page.locator('#results-page-title')).toContainText('Bookmarklet XSS Safe');
    expect(page.url()).not.toContain('#bookmarklet-data=');

    const xssFlag = await page.evaluate(() => window.__xss);
    expect(xssFlag).toBeUndefined();
  });

  test('renders bookmarklet modal cleanly at 375x812 mobile viewport with zero horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(env.appUrl);

    const initialOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(initialOverflow).toBe(false);

    await page.locator('#footer-bookmarklet-btn').click();
    await expect(page.locator('#bookmarklet-modal')).toBeVisible();

    const modalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(modalOverflow).toBe(false);
  });
});
