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
  test('opens modal from triggers, toggles fallback modes, builds safe javascript: URL without # or %, copies code, and closes on Escape', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);

    await page.locator('#footer-bookmarklet-btn').click();
    await expect(page.locator('#bookmarklet-modal')).toBeVisible();
    await expect(page.locator('#bookmarklet-mode-auto')).toBeChecked();

    const dragHref = await page.locator('#bookmarklet-drag-link').getAttribute('href');
    const previewCode = await page.locator('#bookmarklet-code-preview').inputValue();

    expect(dragHref).toBeTruthy();
    expect(dragHref.startsWith('javascript:')).toBe(true);
    expect(previewCode).toBe(dragHref);
    expect(previewCode.length).toBeLessThan(3100);
    expect(previewCode).not.toContain('#');
    expect(previewCode).not.toContain('%');
    await expect(page.locator('[data-testid="bookmarklet-size-hint"]')).toContainText(/chars/i);

    await page.locator('#bookmarklet-mode-bar').click();
    await expect(page.locator('#bookmarklet-mode-bar')).toBeChecked();
    const barDragHref = await page.locator('#bookmarklet-drag-link').getAttribute('href');
    const barPreviewCode = await page.locator('#bookmarklet-code-preview').inputValue();

    expect(barPreviewCode.startsWith('javascript:')).toBe(true);
    expect(barDragHref).toBe(barPreviewCode);
    expect(barPreviewCode.length).toBeLessThan(3100);
    expect(barPreviewCode).not.toBe(previewCode);
    expect(barPreviewCode).not.toContain('#');
    expect(barPreviewCode).not.toContain('%');

    await page.locator('#bookmarklet-mode-auto').click();
    await expect(page.locator('#bookmarklet-code-preview')).toHaveValue(previewCode);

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

  test('auto-navigates same tab when window.open is blocked (Brave Shields) and extracts all 5 videos without alert', async ({
    page,
    context,
  }) => {
    await page.goto(env.appUrl);
    await page.locator('#footer-bookmarklet-btn').click();
    await expect(page.locator('#bookmarklet-mode-auto')).toBeChecked();
    const bookmarkletCode = await page.locator('#bookmarklet-code-preview').inputValue();
    const scriptBody = bookmarkletCode.slice('javascript:'.length);

    const targetPage = await context.newPage();
    const dialogs = [];
    targetPage.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });

    await targetPage.goto(`${env.targetUrl}/no-cors-page`);
    await Promise.all([
      targetPage.waitForURL((url) => url.href.startsWith(env.appUrl)),
      targetPage.evaluate((code) => {
        window.open = () => null;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Run';
        btn.addEventListener('click', () => {
          new Function(code)();
        });
        document.body.appendChild(btn);
        btn.click();
      }, scriptBody),
    ]);

    await expect(targetPage.locator('#results-section')).toBeVisible();
    await expect(targetPage.locator('#results-page-title')).toContainText('Multi Video Page');
    await expect(targetPage.locator('[data-testid="video-card"]')).toHaveCount(5);
    expect(targetPage.url()).not.toContain('#bookmarklet-data=');
    expect(dialogs).toEqual([]);
  });

  test('shows floating bar in bar mode when window.open is blocked, copies HTML cleanly, and opens new tab via postMessage', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(env.appUrl);
    await page.locator('#footer-bookmarklet-btn').click();
    await page.locator('#bookmarklet-mode-bar').click();
    const bookmarkletCode = await page.locator('#bookmarklet-code-preview').inputValue();
    const scriptBody = bookmarkletCode.slice('javascript:'.length);

    const targetPage = await context.newPage();
    const dialogs = [];
    targetPage.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });

    await targetPage.goto(`${env.targetUrl}/no-cors-page`);
    await targetPage.evaluate((code) => {
      window.open = () => null;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Run';
      btn.addEventListener('click', () => {
        new Function(code)();
      });
      document.body.appendChild(btn);
      btn.click();
    }, scriptBody);

    await expect(targetPage.locator('#pulltab-bm-bar')).toBeVisible();
    await expect(targetPage.locator('#pulltab-bm-newtab')).toBeVisible();
    await expect(targetPage.locator('#pulltab-bm-sametab')).toBeVisible();
    await expect(targetPage.locator('#pulltab-bm-copy')).toBeVisible();
    await expect(targetPage.locator('#pulltab-bm-close')).toBeVisible();

    await targetPage.locator('#pulltab-bm-copy').click();
    await expect(targetPage.locator('#pulltab-bm-copy')).toHaveText('Copied!');

    const copiedHtml = await targetPage.evaluate(() => navigator.clipboard.readText());
    expect(copiedHtml).toContain('Multi Video Page');
    expect(copiedHtml).toContain('/media/clip-1080p.webm');
    expect(copiedHtml).not.toContain('pulltab-bm-bar');

    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      targetPage.locator('#pulltab-bm-newtab').click(),
    ]);

    await popup.waitForLoadState('domcontentloaded');
    await expect(popup.locator('#results-section')).toBeVisible();
    await expect(popup.locator('#results-page-title')).toContainText('Multi Video Page');
    await expect(popup.locator('[data-testid="video-card"]')).toHaveCount(5);
    await expect(popup.locator('#status-banner')).toContainText(/Bookmarklet/i);

    await expect(targetPage.locator('#pulltab-bm-bar')).toHaveCount(0);
    expect(targetPage.url()).toBe(`${env.targetUrl}/no-cors-page`);
    expect(dialogs).toEqual([]);
  });

  test('supports floating bar Same Tab link and falls back to floating bar on empty pages in auto mode', async ({
    page,
    context,
  }) => {
    await page.goto(env.appUrl);
    await page.locator('#footer-bookmarklet-btn').click();
    await expect(page.locator('#bookmarklet-mode-auto')).toBeChecked();
    const autoCode = await page.locator('#bookmarklet-code-preview').inputValue();
    const autoScript = autoCode.slice('javascript:'.length);

    await page.locator('#bookmarklet-mode-bar').click();
    const barCode = await page.locator('#bookmarklet-code-preview').inputValue();
    const barScript = barCode.slice('javascript:'.length);

    const emptyPage = await context.newPage();
    const emptyDialogs = [];
    emptyPage.on('dialog', async (dialog) => {
      emptyDialogs.push(dialog.message());
      await dialog.dismiss();
    });

    await emptyPage.goto(`${env.targetUrl}/empty-page`);
    await emptyPage.evaluate((code) => {
      window.open = () => null;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Run';
      btn.addEventListener('click', () => {
        new Function(code)();
      });
      document.body.appendChild(btn);
      btn.click();
    }, autoScript);

    await expect(emptyPage.locator('#pulltab-bm-bar')).toBeVisible();
    expect(emptyPage.url()).toBe(`${env.targetUrl}/empty-page`);
    await emptyPage.locator('#pulltab-bm-close').click();
    await expect(emptyPage.locator('#pulltab-bm-bar')).toHaveCount(0);
    expect(emptyDialogs).toEqual([]);

    const sameTabPage = await context.newPage();
    const sameTabDialogs = [];
    sameTabPage.on('dialog', async (dialog) => {
      sameTabDialogs.push(dialog.message());
      await dialog.dismiss();
    });

    await sameTabPage.goto(`${env.targetUrl}/no-cors-page`);
    await sameTabPage.evaluate((code) => {
      window.open = () => null;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Run';
      btn.addEventListener('click', () => {
        new Function(code)();
      });
      document.body.appendChild(btn);
      btn.click();
    }, barScript);

    await expect(sameTabPage.locator('#pulltab-bm-sametab')).toBeVisible();
    await Promise.all([
      sameTabPage.waitForURL((url) => url.href.startsWith(env.appUrl)),
      sameTabPage.locator('#pulltab-bm-sametab').click(),
    ]);

    await expect(sameTabPage.locator('#results-section')).toBeVisible();
    await expect(sameTabPage.locator('#results-page-title')).toContainText('Multi Video Page');
    await expect(sameTabPage.locator('[data-testid="video-card"]')).toHaveCount(5);
    expect(sameTabDialogs).toEqual([]);
  });

  test('recovers MSE/blob fetch streams via Resource Timing and open Shadow DOM videos in both postMessage and same-tab fallback', async ({
    page,
    context,
  }) => {
    await page.goto(env.appUrl);
    await page.locator('#footer-bookmarklet-btn').click();
    const bookmarkletCode = await page.locator('#bookmarklet-code-preview').inputValue();
    const scriptBody = bookmarkletCode.slice('javascript:'.length);

    // 1) Normal postMessage path
    const targetPage = await context.newPage();
    await targetPage.goto(`${env.targetUrl}/mse-blob-page`);
    await targetPage.waitForFunction(() => Boolean(window.__mseReady) && performance.getEntriesByType('resource').some((e) => e.name.includes('/media/master.m3u8')));

    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      targetPage.evaluate((code) => {
        const btn = document.createElement('button');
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
    await expect(popup.locator('#results-page-title')).toContainText('MSE Blob Player');
    await expect(popup.locator('[data-testid="video-card"]')).toHaveCount(2);
    await expect(popup.locator('#results-list')).toContainText('/media/master.m3u8');
    await expect(popup.locator('#results-list')).toContainText('/media/clip-720p.webm');

    // 2) Brave Shields / popup-blocked same-tab fallback path
    const blockedPage = await context.newPage();
    await blockedPage.goto(`${env.targetUrl}/mse-blob-page`);
    await blockedPage.waitForFunction(() => Boolean(window.__mseReady) && performance.getEntriesByType('resource').some((e) => e.name.includes('/media/master.m3u8')));

    await Promise.all([
      blockedPage.waitForURL((url) => url.href.startsWith(env.appUrl)),
      blockedPage.evaluate((code) => {
        window.open = () => null;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Run';
        btn.addEventListener('click', () => {
          new Function(code)();
        });
        document.body.appendChild(btn);
        btn.click();
      }, scriptBody),
    ]);

    await expect(blockedPage.locator('#results-section')).toBeVisible();
    await expect(blockedPage.locator('#results-page-title')).toContainText('MSE Blob Player');
    await expect(blockedPage.locator('[data-testid="video-card"]')).toHaveCount(2);
    await expect(blockedPage.locator('#results-list')).toContainText('/media/master.m3u8');
    await expect(blockedPage.locator('#results-list')).toContainText('/media/clip-720p.webm');
  });

  test('extracts trailing-slash MP4 URLs, Video.js data-setup configs, and allow-attribute iframe embeds via bookmarklet', async ({
    page,
    context,
  }) => {
    await page.goto(env.appUrl);
    await page.locator('#footer-bookmarklet-btn').click();
    const bookmarkletCode = await page.locator('#bookmarklet-code-preview').inputValue();
    const scriptBody = bookmarkletCode.slice('javascript:'.length);

    const targetPage = await context.newPage();
    const dialogs = [];
    targetPage.on('dialog', async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });

    await targetPage.goto(`${env.targetUrl}/tricky-html-page`);
    await Promise.all([
      targetPage.waitForURL((url) => url.href.startsWith(env.appUrl)),
      targetPage.evaluate((code) => {
        window.open = () => null;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Run';
        btn.addEventListener('click', () => {
          new Function(code)();
        });
        document.body.appendChild(btn);
        btn.click();
      }, scriptBody),
    ]);

    await expect(targetPage.locator('#results-section')).toBeVisible();
    await expect(targetPage.locator('#results-page-title')).toContainText('Tricky Formats Page');
    await expect(targetPage.locator('[data-testid="video-card"]')).toHaveCount(3);
    await expect(targetPage.locator('#results-list')).toContainText('/media/clip-1080p.webm');
    await expect(targetPage.locator('#results-list')).toContainText('/get_file/1/abc/clip-720p.mp4/?br=1200');
    await expect(targetPage.locator('#results-list')).toContainText('/get_file/2/xyz/clip-480p.mp4/?token=abc');
    await expect(targetPage.locator('[data-testid="embed-card"]')).toHaveCount(1);
    await expect(targetPage.locator('#embeds-list')).toContainText(/Vimeo/i);
    expect(dialogs).toEqual([]);
  });

  test('falls back to built-in inline extractor when target CSP blocks external bookmarklet-runner.js', async ({
    page,
    context,
  }) => {
    await page.goto(env.appUrl);
    await page.locator('#footer-bookmarklet-btn').click();
    await expect(page.locator('#bookmarklet-mode-auto')).toBeChecked();
    const bookmarkletCode = await page.locator('#bookmarklet-code-preview').inputValue();
    const scriptBody = bookmarkletCode.slice('javascript:'.length);

    // 1) Normal postMessage popup path under strict script-src CSP
    const targetPage = await context.newPage();
    await targetPage.goto(`${env.targetUrl}/csp-video-page`);

    const [popup] = await Promise.all([
      context.waitForEvent('page'),
      targetPage.evaluate((code) => {
        const btn = document.createElement('button');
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
    await expect(popup.locator('#results-page-title')).toContainText('CSP Protected Video');
    await expect(popup.locator('[data-testid="video-card"]')).toHaveCount(1);
    await expect(popup.locator('#results-list')).toContainText('/media/clip-720p.webm');

    const runnerLoadedOnCsp = await targetPage.evaluate(() => typeof window.__ptbmRun);
    expect(runnerLoadedOnCsp).toBe('undefined');

    // 2) Brave Shields / popup-blocked same-tab path under strict CSP
    const blockedPage = await context.newPage();
    await blockedPage.goto(`${env.targetUrl}/csp-video-page`);

    await Promise.all([
      blockedPage.waitForURL((url) => url.href.startsWith(env.appUrl)),
      blockedPage.evaluate((code) => {
        window.open = () => null;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Run';
        btn.addEventListener('click', () => {
          new Function(code)();
        });
        document.body.appendChild(btn);
        btn.click();
      }, scriptBody),
    ]);

    await expect(blockedPage.locator('#results-section')).toBeVisible();
    await expect(blockedPage.locator('#results-page-title')).toContainText('CSP Protected Video');
    await expect(blockedPage.locator('[data-testid="video-card"]')).toHaveCount(1);
    await expect(blockedPage.locator('#results-list')).toContainText('/media/clip-720p.webm');
  });
});
