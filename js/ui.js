import { normalizeHttpUrl, formatBytes, formatIsoDuration } from './extractor.js';

export function getSafeHttpUrl(rawUrl, baseUrl) {
  const normalized = normalizeHttpUrl(rawUrl, baseUrl);
  if (!normalized) return null;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export async function copyTextToClipboard(text) {
  if (!text) return false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function getElements() {
  return {
    workerStatusBtn: document.getElementById('worker-status-btn'),
    workerStatusLabel: document.querySelector('#worker-status-btn .worker-status-label'),
    historyToggleBtn: document.getElementById('history-toggle-btn'),
    historyCountBadge: document.getElementById('history-count-badge'),
    themeToggleBtn: document.getElementById('theme-toggle-btn'),

    tabUrl: document.getElementById('tab-url'),
    tabHtml: document.getElementById('tab-html'),

    extractForm: document.getElementById('extract-form'),
    urlInput: document.getElementById('url-input'),
    pasteBtn: document.getElementById('paste-btn'),
    clearUrlBtn: document.getElementById('clear-url-btn'),
    extractBtn: document.getElementById('extract-btn'),
    modeHint: document.getElementById('mode-hint'),

    htmlForm: document.getElementById('html-form'),
    htmlBaseUrlInput: document.getElementById('html-base-url-input'),
    htmlSourceInput: document.getElementById('html-source-input'),
    extractHtmlBtn: document.getElementById('extract-html-btn'),

    statusBanner: document.getElementById('status-banner'),
    corsHelpBanner: document.getElementById('cors-help-banner'),
    corsOpenWorkerBtn: document.getElementById('cors-open-worker-btn'),
    corsSwitchHtmlBtn: document.getElementById('cors-switch-html-btn'),
    workerBlockedBanner: document.getElementById('worker-blocked-banner'),
    workerBlockedText: document.getElementById('worker-blocked-text'),
    workerBlockedSwitchHtmlBtn: document.getElementById('worker-blocked-switch-html-btn'),
    workerBlockedBookmarkletBtn: document.getElementById('worker-blocked-bookmarklet-btn'),
    openBookmarkletBtn: document.getElementById('open-bookmarklet-btn'),
    footerBookmarkletBtn: document.getElementById('footer-bookmarklet-btn'),
    headerVersionBadge: document.getElementById('header-version-badge'),
    appVersionBadge: document.getElementById('app-version-badge'),

    capabilitiesStrip: document.getElementById('capabilities-strip'),

    resultsSection: document.getElementById('results-section'),
    resultsPageTitle: document.getElementById('results-page-title'),
    resultsSummary: document.getElementById('results-summary'),
    resultsFilterBar: document.getElementById('results-filter-bar'),
    resultsList: document.getElementById('results-list'),
    embedsSection: document.getElementById('embeds-section'),
    embedsList: document.getElementById('embeds-list'),
    emptyResults: document.getElementById('empty-results'),

    previewModal: document.getElementById('preview-modal'),
    previewVideo: document.getElementById('preview-video'),
    previewTitle: document.getElementById('preview-title'),
    previewNote: document.getElementById('preview-note'),
    previewCloseBtn: document.getElementById('preview-close-btn'),

    workerModal: document.getElementById('worker-modal'),
    workerUrlInput: document.getElementById('worker-url-input'),
    workerTestBtn: document.getElementById('worker-test-btn'),
    workerTestStatus: document.getElementById('worker-test-status'),
    workerSaveBtn: document.getElementById('worker-save-btn'),
    workerResetBtn: document.getElementById('worker-reset-btn'),
    workerCloseBtn: document.getElementById('worker-close-btn'),

    bookmarkletModal: document.getElementById('bookmarklet-modal'),
    bookmarkletCloseBtn: document.getElementById('bookmarklet-close-btn'),
    bookmarkletDragLink: document.getElementById('bookmarklet-drag-link'),
    bookmarkletCopyBtn: document.getElementById('bookmarklet-copy-btn'),
    bookmarkletSizeHint: document.getElementById('bookmarklet-size-hint'),
    bookmarkletCodePreview: document.getElementById('bookmarklet-code-preview'),
    bookmarkletModeAuto: document.getElementById('bookmarklet-mode-auto'),
    bookmarkletModeBar: document.getElementById('bookmarklet-mode-bar'),

    historyDrawer: document.getElementById('history-drawer'),
    historySearchInput: document.getElementById('history-search-input'),
    historyList: document.getElementById('history-list'),
    historyEmpty: document.getElementById('history-empty'),
    historyClearBtn: document.getElementById('history-clear-btn'),
    historyCloseBtn: document.getElementById('history-close-btn')
  };
}

export function applyTheme(els, theme) {
  const resolved = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = resolved;
  if (els.themeToggleBtn) {
    const nextLabel = resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    els.themeToggleBtn.setAttribute('aria-label', nextLabel);
    els.themeToggleBtn.setAttribute('title', nextLabel);
    els.themeToggleBtn.setAttribute('aria-pressed', resolved === 'dark' ? 'true' : 'false');
  }
}

export function renderAppVersion(els, appVersion, buildSha = '') {
  const cleanAppVersion = String(appVersion || '').trim();
  const cleanSha = String(buildSha || '').trim();
  const expected = cleanSha ? `${cleanAppVersion}-${cleanSha}` : cleanAppVersion;
  const rawCssVersion = getComputedStyle(document.documentElement)
    .getPropertyValue('--pulltab-css-version')
    .trim()
    .replace(/^["']|["']$/g, '');
  const cssMatches = Boolean(expected) && rawCssVersion === expected;
  const versionLabel = cleanSha ? `v${cleanAppVersion} (${cleanSha})` : `v${cleanAppVersion}`;

  if (els.headerVersionBadge) {
    els.headerVersionBadge.textContent = versionLabel;
    els.headerVersionBadge.title = cleanSha
      ? `Pull-Tab v${cleanAppVersion} · Build ${cleanSha}`
      : `Pull-Tab v${cleanAppVersion}`;
  }

  if (els.appVersionBadge) {
    els.appVersionBadge.dataset.cssSync = cssMatches ? 'ok' : 'stale';
    if (cssMatches) {
      els.appVersionBadge.textContent = `${versionLabel} · CSS ok`;
      els.appVersionBadge.title = `JS ${expected} matches loaded CSS (${rawCssVersion})`;
    } else {
      const foundLabel = rawCssVersion || 'missing';
      els.appVersionBadge.textContent = `${versionLabel} · CSS stale (${foundLabel} — hard refresh)`;
      els.appVersionBadge.title = `JS expects CSS ${expected}, loaded ${foundLabel}. Hard refresh if styles look outdated.`;
    }
  }
}

export function setActiveTab(els, tab) {
  const isUrl = tab !== 'html';
  els.tabUrl.classList.toggle('is-active', isUrl);
  els.tabUrl.setAttribute('aria-selected', isUrl ? 'true' : 'false');
  els.tabHtml.classList.toggle('is-active', !isUrl);
  els.tabHtml.setAttribute('aria-selected', !isUrl ? 'true' : 'false');
  els.extractForm.hidden = !isUrl;
  els.htmlForm.hidden = isUrl;
}

export function updateWorkerIndicator(els, workerUrl) {
  const active = Boolean(workerUrl);
  els.workerStatusBtn.dataset.mode = active ? 'worker' : 'direct';
  if (els.workerStatusLabel) {
    els.workerStatusLabel.textContent = active ? 'Worker Active' : 'Direct Mode';
  }
  if (els.modeHint) {
    els.modeHint.textContent = active
      ? 'Worker proxy active — cross-origin pages, file size probing, and proxied downloads enabled.'
      : 'Runs locally in Direct Mode for direct media URLs and CORS-enabled sites.';
  }
}

export function setLoading(els, isLoading, mode = 'url') {
  const spinner = els.extractBtn.querySelector('.btn-spinner');
  const label = els.extractBtn.querySelector('.btn-label');
  els.extractBtn.disabled = isLoading;
  els.extractHtmlBtn.disabled = isLoading;

  if (spinner) {
    spinner.hidden = !(isLoading && mode === 'url');
  }
  if (label) {
    label.textContent = isLoading && mode === 'url' ? 'Pulling…' : 'Pull Media';
  }
  els.extractHtmlBtn.textContent = isLoading && mode === 'html' ? 'Extracting…' : 'Extract from HTML';
}

export function showStatus(els, message, tone = 'info') {
  els.statusBanner.textContent = message;
  els.statusBanner.dataset.tone = tone;
  els.statusBanner.hidden = false;
}

export function clearStatus(els) {
  els.statusBanner.textContent = '';
  delete els.statusBanner.dataset.tone;
  els.statusBanner.hidden = true;
}

export function showCorsHelp(els) {
  els.corsHelpBanner.hidden = false;
}

export function hideCorsHelp(els) {
  els.corsHelpBanner.hidden = true;
}

export function showWorkerBlockedHelp(els, fetchMeta = {}) {
  if (!els.workerBlockedBanner) return;
  if (els.workerBlockedText) {
    if (fetchMeta.blockReason === 'challenge') {
      els.workerBlockedText.textContent =
        'The target site returned an anti-bot or challenge page to the Cloudflare Worker instead of its video HTML. Open the page in your browser and paste its HTML source instead.';
    } else {
      const bytes = Number(fetchMeta.bodyBytes);
      const sizeText = Number.isFinite(bytes) && bytes >= 0 ? ` (${bytes} byte${bytes === 1 ? '' : 's'})` : '';
      els.workerBlockedText.textContent =
        `The Worker received a tiny non-HTML response${sizeText} instead of a full webpage — this site likely blocks Cloudflare Worker requests. Open the page in your browser and paste its HTML source instead.`;
    }
  }
  els.workerBlockedBanner.hidden = false;
}

export function hideWorkerBlockedHelp(els) {
  if (els.workerBlockedBanner) {
    els.workerBlockedBanner.hidden = true;
  }
}

function formatVideoDuration(duration) {
  if (duration === null || duration === undefined || duration === '') return '';
  if (typeof duration === 'string') {
    if (/^P/i.test(duration)) {
      return formatIsoDuration(duration) || duration;
    }
    return duration;
  }
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
    const totalSecs = Math.round(duration);
    const hrs = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);
    const secs = totalSecs % 60;
    if (hrs > 0) {
      return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }
  return '';
}

function buildMetaText(video) {
  const parts = [];
  if (video.format) {
    parts.push(String(video.format).toUpperCase());
  } else if (video.kind) {
    parts.push(String(video.kind).toUpperCase());
  }

  if (video.quality) {
    parts.push(String(video.quality));
  } else if (video.width && video.height) {
    parts.push(`${video.width}×${video.height}`);
  }

  if (typeof video.sizeBytes === 'number' && Number.isFinite(video.sizeBytes) && video.sizeBytes > 0) {
    const formattedSize = formatBytes(video.sizeBytes);
    if (formattedSize) parts.push(formattedSize);
  }

  const formattedDuration = formatVideoDuration(video.duration);
  if (formattedDuration) {
    parts.push(formattedDuration);
  }

  if (typeof video.bandwidth === 'number' && Number.isFinite(video.bandwidth) && video.bandwidth > 0) {
    parts.push(`${Math.round(video.bandwidth / 1000)} kbps`);
  }

  if (video.sourceTag) {
    parts.push(String(video.sourceTag));
  }

  return parts.join(' · ') || 'Media Stream';
}

function populateThumbBadge(box, video) {
  box.replaceChildren();
  box.classList.remove('has-image');

  const formatBadge = document.createElement('span');
  formatBadge.className = 'video-format-badge';
  formatBadge.textContent = (video.format || video.kind || 'VIDEO').toUpperCase();
  box.appendChild(formatBadge);

  if (video.quality) {
    const qualityChip = document.createElement('span');
    qualityChip.className = 'video-quality-chip';
    qualityChip.textContent = String(video.quality);
    box.appendChild(qualityChip);
  }
}

function escapeShellSingleArg(value) {
  return String(value || '')
    .replace(/[\r\n\0]/g, '')
    .replace(/'/g, "'\\''");
}

const FFMPEG_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function buildFfmpegStreamCommand(video, referer = '') {
  const streamUrl =
    getSafeHttpUrl(video?.manifestUrl) ||
    getSafeHttpUrl(video?.url) ||
    String(video?.manifestUrl || video?.url || '');
  const rawName = String(video?.filename || video?.title || 'video').trim() || 'video';
  const cleanedName = rawName.replace(/[\\/"\r\n\0<>|:*?]/g, '_').replace(/\.+$/, '');
  const baseName = cleanedName.replace(/\.(m3u8|m3u|mpd)$/i, '') || 'video';
  const outputName = /\.(mp4|mkv|ts|mov|webm)$/i.test(baseName) ? baseName : `${baseName}.mp4`;
  const safeReferer = getSafeHttpUrl(referer);
  if (safeReferer) {
    return `ffmpeg -referer '${escapeShellSingleArg(safeReferer)}' -user_agent '${escapeShellSingleArg(FFMPEG_USER_AGENT)}' -i '${escapeShellSingleArg(streamUrl)}' -c copy '${escapeShellSingleArg(outputName)}'`;
  }
  return `ffmpeg -i '${escapeShellSingleArg(streamUrl)}' -c copy '${escapeShellSingleArg(outputName)}'`;
}

export function buildYtdlpCommand(video, referer = '') {
  const targetUrl =
    getSafeHttpUrl(video?.manifestUrl) ||
    getSafeHttpUrl(video?.url) ||
    String(video?.manifestUrl || video?.url || '');
  const rawName = String(video?.filename || video?.title || 'video').trim() || 'video';
  const cleanedName = rawName.replace(/[\\/"\r\n\0<>|:*?]/g, '_').replace(/\.+$/, '') || 'video';
  const outputTemplate = /\.[a-z0-9]{2,5}$/i.test(cleanedName) ? cleanedName : `${cleanedName}.%(ext)s`;
  const safeReferer = getSafeHttpUrl(referer);
  if (safeReferer) {
    return `yt-dlp --referer '${escapeShellSingleArg(safeReferer)}' --user-agent '${escapeShellSingleArg(FFMPEG_USER_AGENT)}' -o '${escapeShellSingleArg(outputTemplate)}' '${escapeShellSingleArg(targetUrl)}'`;
  }
  return `yt-dlp --user-agent '${escapeShellSingleArg(FFMPEG_USER_AGENT)}' -o '${escapeShellSingleArg(outputTemplate)}' '${escapeShellSingleArg(targetUrl)}'`;
}

export function showDownloadAuthRecovery(
  recoveryEl,
  video,
  referer = '',
  { statusCode = 403, onCopyYtdlp } = {}
) {
  if (!recoveryEl) return;
  recoveryEl.replaceChildren();
  recoveryEl.hidden = false;

  const hintEl = document.createElement('p');
  hintEl.className = 'recovery-hint';
  if (statusCode === 410) {
    hintEl.textContent =
      'Upstream returned HTTP 410 Gone (often IP-locked to your device or token expired). Try opening directly from your browser, copy a yt-dlp command, or re-run the bookmarklet on the source page:';
  } else {
    hintEl.textContent =
      'Blocked by upstream host (403/401 — often IP-locked or session-bound). Try a direct browser download or copy a yt-dlp command:';
  }

  const actionsEl = document.createElement('div');
  actionsEl.className = 'recovery-actions';

  const safeDirectUrl = getSafeHttpUrl(video?.url);
  if (safeDirectUrl) {
    const directLink = document.createElement('a');
    directLink.className = 'recovery-btn';
    directLink.dataset.testid = 'direct-download-fallback';
    directLink.href = safeDirectUrl;
    directLink.target = '_blank';
    directLink.rel = 'noopener noreferrer';
    directLink.referrerPolicy = 'no-referrer';
    if (video?.filename) {
      directLink.download = String(video.filename);
    }
    directLink.textContent = 'Try Direct Download';
    actionsEl.appendChild(directLink);
  }

  const safeReferer = getSafeHttpUrl(referer);
  if (statusCode === 410 && safeReferer) {
    const sourceLink = document.createElement('a');
    sourceLink.className = 'recovery-btn';
    sourceLink.dataset.testid = 'reopen-source-page';
    sourceLink.href = safeReferer;
    sourceLink.target = '_blank';
    sourceLink.rel = 'noopener noreferrer';
    sourceLink.textContent = 'Open Source Page';
    actionsEl.appendChild(sourceLink);
  }

  const ytdlpBtn = document.createElement('button');
  ytdlpBtn.type = 'button';
  ytdlpBtn.className = 'recovery-btn';
  ytdlpBtn.dataset.testid = 'copy-ytdlp-btn';
  ytdlpBtn.textContent = 'Copy yt-dlp';
  ytdlpBtn.addEventListener('click', () => {
    onCopyYtdlp?.(buildYtdlpCommand(video, referer), ytdlpBtn);
  });
  actionsEl.appendChild(ytdlpBtn);

  recoveryEl.append(hintEl, actionsEl);
}

function createVideoCard(video, handlers, pageReferer = '') {
  const kindLower = String(video.kind || 'video').toLowerCase();
  const isHls = kindLower === 'hls';
  const isDash = kindLower === 'dash';
  const isStream = isHls || isDash;
  const isDrm = Boolean(video.drm);
  const card = document.createElement('article');
  card.className = 'video-card';
  card.dataset.testid = 'video-card';
  card.dataset.videoFormat = String(video.format || 'unknown').toLowerCase();
  card.dataset.videoKind = kindLower;
  if (isDrm) {
    card.dataset.drm = 'true';
  }

  const thumbBox = document.createElement('div');
  thumbBox.className = 'video-thumb-box';
  const safeThumb = getSafeHttpUrl(video.thumbnail);
  if (safeThumb) {
    thumbBox.classList.add('has-image');
    const img = document.createElement('img');
    img.className = 'video-thumb-img';
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = safeThumb;
    img.addEventListener('error', () => {
      populateThumbBadge(thumbBox, video);
    });
    thumbBox.appendChild(img);
  } else {
    populateThumbBadge(thumbBox, video);
  }

  const body = document.createElement('div');
  body.className = 'video-card-body';

  const titleEl = document.createElement('h3');
  titleEl.className = 'video-title';
  titleEl.dataset.testid = 'video-title';
  titleEl.textContent = video.title || video.filename || 'Untitled Media';

  const metaEl = document.createElement('div');
  metaEl.className = 'video-meta';
  metaEl.dataset.testid = 'video-meta';
  metaEl.textContent = buildMetaText(video);

  const urlEl = document.createElement('div');
  urlEl.className = 'video-url-line';
  urlEl.textContent = video.url || '';
  if (video.url) {
    urlEl.title = video.url;
  }

  const progressEl = document.createElement('div');
  progressEl.className = 'download-progress';
  progressEl.dataset.testid = 'download-progress';
  progressEl.hidden = true;

  const recoveryEl = document.createElement('div');
  recoveryEl.className = 'download-recovery';
  recoveryEl.dataset.testid = 'download-recovery';
  recoveryEl.hidden = true;

  if (isDrm) {
    const drmSystems =
      Array.isArray(video.drmSystems) && video.drmSystems.length > 0
        ? video.drmSystems.join(', ')
        : 'Encrypted';
    const drmBadge = document.createElement('span');
    drmBadge.className = 'drm-badge';
    drmBadge.dataset.testid = 'drm-badge';
    drmBadge.textContent = `DRM Protected (${drmSystems})`;

    const drmNote = document.createElement('p');
    drmNote.className = 'drm-note';
    drmNote.textContent = 'Encrypted stream detected — Pull-Tab does not bypass DRM.';

    body.append(titleEl, metaEl, drmBadge, drmNote, urlEl, progressEl, recoveryEl);
  } else {
    body.append(titleEl, metaEl, urlEl, progressEl, recoveryEl);
  }

  const actions = document.createElement('div');
  actions.className = 'video-card-actions';

  const previewBtn = document.createElement('button');
  previewBtn.type = 'button';
  previewBtn.className = 'card-btn';
  previewBtn.dataset.testid = 'preview-btn';
  previewBtn.textContent = 'Preview';
  if (isDrm) {
    previewBtn.disabled = true;
    previewBtn.title = 'DRM-protected streams cannot be previewed';
  }
  previewBtn.addEventListener('click', () => {
    handlers.onPreview(video);
  });

  const downloadBtn = document.createElement('button');
  downloadBtn.type = 'button';
  downloadBtn.className = 'card-btn card-btn-primary';
  downloadBtn.dataset.testid = 'download-btn';
  if (isDrm) {
    downloadBtn.disabled = true;
    downloadBtn.textContent = 'DRM Protected';
    downloadBtn.title = 'DRM-protected streams cannot be downloaded';
  } else {
    downloadBtn.textContent = isHls ? 'Save .m3u8' : isDash ? 'Save .mpd' : 'Download';
  }
  downloadBtn.addEventListener('click', () => {
    handlers.onDownload(video, { downloadBtn, progressEl, recoveryEl });
  });

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'card-btn';
  copyBtn.dataset.testid = 'copy-link-btn';
  copyBtn.textContent = 'Copy Link';
  copyBtn.addEventListener('click', () => {
    handlers.onCopy(video.url, copyBtn);
  });

  if (isStream) {
    const ffmpegBtn = document.createElement('button');
    ffmpegBtn.type = 'button';
    ffmpegBtn.className = 'card-btn';
    ffmpegBtn.dataset.testid = 'copy-ffmpeg-btn';
    ffmpegBtn.textContent = 'Copy ffmpeg';
    ffmpegBtn.title = isDash
      ? 'Copy ffmpeg command to download and remux this DASH stream to MP4'
      : 'Copy ffmpeg command to download and remux this HLS stream to MP4';
    ffmpegBtn.addEventListener('click', () => {
      handlers.onCopyFfmpeg?.(buildFfmpegStreamCommand(video, pageReferer), ffmpegBtn);
    });
    actions.append(previewBtn, downloadBtn, ffmpegBtn, copyBtn);
  } else {
    actions.append(previewBtn, downloadBtn, copyBtn);
  }

  card.append(thumbBox, body, actions);

  return card;
}

function createEmbedCard(embed, handlers) {
  const card = document.createElement('article');
  card.className = 'embed-card';
  card.dataset.testid = 'embed-card';

  const main = document.createElement('div');
  main.className = 'embed-card-main';

  const providerEl = document.createElement('span');
  providerEl.className = 'embed-provider';
  providerEl.textContent = embed.provider || 'Embed';

  const titleEl = document.createElement('h4');
  titleEl.className = 'embed-title';
  titleEl.textContent = embed.title || `${embed.provider || 'Embedded'} Player`;

  const urlEl = document.createElement('p');
  urlEl.className = 'embed-url';
  urlEl.textContent = embed.url || '';
  if (embed.url) {
    urlEl.title = embed.url;
  }

  main.append(providerEl, titleEl, urlEl);

  const actions = document.createElement('div');
  actions.className = 'video-card-actions';

  const safeEmbedUrl = getSafeHttpUrl(embed.url);
  if (safeEmbedUrl) {
    const scanBtn = document.createElement('button');
    scanBtn.type = 'button';
    scanBtn.className = 'card-btn card-btn-primary';
    scanBtn.dataset.testid = 'scan-embed-btn';
    scanBtn.textContent = 'Scan Embed';
    scanBtn.title = 'Scan this embedded player page using the parent page Referer';
    scanBtn.addEventListener('click', () => {
      handlers.onScanEmbed?.(embed, scanBtn);
    });
    actions.appendChild(scanBtn);

    const openLink = document.createElement('a');
    openLink.className = 'card-btn embed-link-btn';
    openLink.setAttribute('href', safeEmbedUrl);
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.textContent = 'Open Embed';
    actions.appendChild(openLink);
  }

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'card-btn';
  copyBtn.textContent = 'Copy Link';
  copyBtn.addEventListener('click', () => {
    handlers.onCopy(embed.url, copyBtn);
  });

  actions.appendChild(copyBtn);
  card.append(main, actions);
  return card;
}

export function renderResults(els, result, handlers) {
  const videos = Array.isArray(result?.videos) ? result.videos : [];
  const embeds = Array.isArray(result?.embeds) ? result.embeds : [];
  const pageReferer = getSafeHttpUrl(result?.pageUrl || '') || '';

  if (els.capabilitiesStrip) {
    els.capabilitiesStrip.hidden = true;
  }
  els.resultsSection.hidden = false;

  els.resultsPageTitle.textContent = result?.pageTitle || 'Extracted Media';

  const modeLabel = result?.mode === 'worker'
    ? 'Worker Mode'
    : result?.mode === 'paste-html'
      ? 'Paste HTML Mode'
      : 'Direct Mode';

  const streamLabel = `${videos.length} stream${videos.length === 1 ? '' : 's'}`;
  const embedLabel = `${embeds.length} embed${embeds.length === 1 ? '' : 's'}`;
  els.resultsSummary.textContent = `${streamLabel} · ${embedLabel} · ${modeLabel}`;

  els.resultsList.replaceChildren();
  for (const video of videos) {
    els.resultsList.appendChild(createVideoCard(video, handlers, pageReferer));
  }

  els.embedsList.replaceChildren();
  for (const embed of embeds) {
    els.embedsList.appendChild(createEmbedCard(embed, handlers));
  }

  applyResultsFilter(els, 'all');
}

export function applyResultsFilter(els, filter = 'all') {
  const validFilters = new Set(['all', 'video', 'hls', 'dash', 'embed']);
  const activeFilter = validFilters.has(filter) ? filter : 'all';

  const filterButtons = els.resultsFilterBar.querySelectorAll('[data-filter]');
  for (const btn of filterButtons) {
    const match = btn.dataset.filter === activeFilter;
    btn.classList.toggle('is-active', match);
    btn.setAttribute('aria-pressed', match ? 'true' : 'false');
  }

  const cards = els.resultsList.querySelectorAll('[data-testid="video-card"]');
  let visibleVideos = 0;
  for (const card of cards) {
    const kind = card.dataset.videoKind || 'video';
    let show = false;
    if (activeFilter === 'all') {
      show = true;
    } else if (activeFilter === 'video') {
      show = kind === 'video' || kind === 'audio';
    } else if (activeFilter === 'hls') {
      show = kind === 'hls';
    } else if (activeFilter === 'dash') {
      show = kind === 'dash';
    }
    card.hidden = !show;
    if (show) visibleVideos += 1;
  }

  const embedCards = els.embedsList.querySelectorAll('[data-testid="embed-card"]');
  const showEmbeds = (activeFilter === 'all' || activeFilter === 'embed') && embedCards.length > 0;
  els.embedsSection.hidden = !showEmbeds;
  els.resultsList.hidden = visibleVideos === 0;
  els.emptyResults.hidden = visibleVideos > 0 || showEmbeds;
}

export function flashButtonLabel(button, temporaryLabel, durationMs = 1800) {
  if (!button) return;
  if (!button.dataset.originalLabel) {
    button.dataset.originalLabel = button.textContent || '';
  }
  if (button._resetLabelTimer) {
    clearTimeout(button._resetLabelTimer);
  }
  button.textContent = temporaryLabel;
  button._resetLabelTimer = setTimeout(() => {
    button.textContent = button.dataset.originalLabel || '';
    button._resetLabelTimer = null;
  }, durationMs);
}

export function setDocumentReferrerPolicy(policy = 'strict-origin-when-cross-origin') {
  if (typeof document === 'undefined' || !document.head) return;
  for (const existing of document.head.querySelectorAll('meta[name="referrer"]')) {
    existing.remove();
  }
  const meta = document.createElement('meta');
  meta.name = 'referrer';
  meta.content = policy;
  document.head.appendChild(meta);
}

export function openPreviewModal(els, streamUrl, title, directUrl = '') {
  const safeStreamUrl = getSafeHttpUrl(streamUrl);
  const safeDirectUrl = getSafeHttpUrl(directUrl);
  const initialUrl = safeStreamUrl || safeDirectUrl;
  if (!initialUrl) return false;

  els.previewTitle.textContent = title || 'Video Preview';
  els.previewNote.hidden = true;
  els.previewNote.replaceChildren();
  setDocumentReferrerPolicy('strict-origin-when-cross-origin');
  els.previewVideo.dataset.fallbackStage = 'primary';
  els.previewVideo.dataset.directUrl = safeDirectUrl || initialUrl;
  els.previewVideo.src = initialUrl;
  els.previewModal.hidden = false;
  els.previewVideo.load();
  return true;
}

export function showPreviewFallbackNote(els, directUrl, message) {
  if (!els.previewNote) return;
  els.previewNote.replaceChildren();
  els.previewNote.appendChild(document.createTextNode(`${message} `));
  const safeDirectUrl = getSafeHttpUrl(directUrl);
  if (safeDirectUrl) {
    const link = document.createElement('a');
    link.href = safeDirectUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.referrerPolicy = 'no-referrer';
    link.dataset.testid = 'preview-direct-link';
    link.textContent = 'Open video directly';
    els.previewNote.appendChild(link);
  }
  els.previewNote.hidden = false;
}

export function closePreviewModal(els) {
  els.previewVideo.dataset.fallbackStage = '';
  els.previewVideo.dataset.directUrl = '';
  setDocumentReferrerPolicy('strict-origin-when-cross-origin');
  els.previewVideo.pause();
  els.previewVideo.removeAttribute('src');
  els.previewVideo.load();
  els.previewNote.hidden = true;
  els.previewNote.replaceChildren();
  els.previewModal.hidden = true;
}

export function openWorkerModal(els, currentWorkerUrl) {
  els.workerUrlInput.value = currentWorkerUrl || '';
  els.workerTestStatus.textContent = '';
  delete els.workerTestStatus.dataset.state;
  els.workerModal.hidden = false;
  els.workerUrlInput.focus();
}

export function closeWorkerModal(els) {
  els.workerModal.hidden = true;
}

export function setWorkerTestStatus(els, message, state = '') {
  els.workerTestStatus.textContent = message;
  if (state) {
    els.workerTestStatus.dataset.state = state;
  } else {
    delete els.workerTestStatus.dataset.state;
  }
}

export function updateBookmarkletCode(els, bookmarkletCode) {
  const code = typeof bookmarkletCode === 'string' && bookmarkletCode.startsWith('javascript:')
    ? bookmarkletCode
    : '';
  if (els.bookmarkletDragLink) {
    if (code) {
      els.bookmarkletDragLink.setAttribute('href', code);
    } else {
      els.bookmarkletDragLink.setAttribute('href', '#bookmarklet');
    }
  }
  if (els.bookmarkletCodePreview) {
    els.bookmarkletCodePreview.value = code;
  }
  if (els.bookmarkletSizeHint) {
    els.bookmarkletSizeHint.textContent = code
      ? `Compact mobile-safe loader (${code.length.toLocaleString()} chars) · auto-updates from Pull-Tab with built-in CSP fallback.`
      : '';
  }
}

export function setBookmarkletFallbackModeUI(els, mode = 'auto') {
  const isBar = mode === 'bar';
  if (els.bookmarkletModeAuto) {
    els.bookmarkletModeAuto.checked = !isBar;
  }
  if (els.bookmarkletModeBar) {
    els.bookmarkletModeBar.checked = isBar;
  }
}

export function openBookmarkletModal(els, bookmarkletCode, mode = 'auto') {
  if (!els.bookmarkletModal) return;
  setBookmarkletFallbackModeUI(els, mode);
  updateBookmarkletCode(els, bookmarkletCode);
  els.bookmarkletModal.hidden = false;
  if (els.bookmarkletCopyBtn) {
    els.bookmarkletCopyBtn.focus();
  }
}

export function closeBookmarkletModal(els) {
  if (els.bookmarkletModal) {
    els.bookmarkletModal.hidden = true;
  }
}

export function openHistoryDrawer(els) {
  els.historyDrawer.hidden = false;
  els.historySearchInput.focus();
}

export function closeHistoryDrawer(els) {
  els.historyDrawer.hidden = true;
}

function formatHistoryTimestamp(isoOrMs) {
  if (!isoOrMs) return '';
  const date = new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function renderHistory(els, entries, searchQuery, handlers) {
  const allEntries = Array.isArray(entries) ? entries : [];
  const total = allEntries.length;

  if (total > 0) {
    els.historyCountBadge.textContent = String(total);
    els.historyCountBadge.hidden = false;
  } else {
    els.historyCountBadge.textContent = '0';
    els.historyCountBadge.hidden = true;
  }

  const query = String(searchQuery || '').trim().toLowerCase();
  const filtered = query
    ? allEntries.filter((entry) => {
        const title = String(entry.title || '').toLowerCase();
        const url = String(entry.url || '').toLowerCase();
        return title.includes(query) || url.includes(query);
      })
    : allEntries;

  els.historyList.replaceChildren();
  for (const entry of filtered) {
    const li = document.createElement('li');
    li.className = 'history-item';
    li.dataset.testid = 'history-item';

    const main = document.createElement('div');
    main.className = 'history-item-main';

    const titleEl = document.createElement('p');
    titleEl.className = 'history-item-title';
    titleEl.textContent = entry.title || entry.url || 'Untitled';

    const urlEl = document.createElement('p');
    urlEl.className = 'history-item-url';
    urlEl.textContent = entry.url || '';
    if (entry.url) {
      urlEl.title = entry.url;
    }

    const metaParts = [];
    const count = Number.isFinite(entry.videoCount) ? entry.videoCount : 0;
    metaParts.push(`${count} stream${count === 1 ? '' : 's'}`);
    if (entry.mode) metaParts.push(String(entry.mode));
    const ts = formatHistoryTimestamp(entry.timestamp || entry.createdAt || entry.updatedAt);
    if (ts) metaParts.push(ts);

    const metaEl = document.createElement('p');
    metaEl.className = 'history-item-meta';
    metaEl.textContent = metaParts.join(' · ');

    main.append(titleEl, urlEl, metaEl);

    const actions = document.createElement('div');
    actions.className = 'history-item-actions';

    const rerunBtn = document.createElement('button');
    rerunBtn.type = 'button';
    rerunBtn.className = 'card-btn card-btn-primary';
    rerunBtn.dataset.testid = 'history-rerun-btn';
    rerunBtn.textContent = 'Re-run';
    rerunBtn.addEventListener('click', () => {
      handlers.onRerun(entry);
    });

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'card-btn danger-text';
    deleteBtn.dataset.testid = 'history-delete-btn';
    deleteBtn.textContent = 'Delete';
    deleteBtn.addEventListener('click', () => {
      handlers.onDelete(entry);
    });

    actions.append(rerunBtn, deleteBtn);
    li.append(main, actions);
    els.historyList.appendChild(li);
  }

  els.historyEmpty.hidden = filtered.length > 0;
}
