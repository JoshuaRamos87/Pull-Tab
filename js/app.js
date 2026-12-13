import { normalizeHttpUrl, formatBytes } from './extractor.js';
import { PullTabClient } from './client.js';
import { APP_VERSION } from './version.js';
import {
  buildBookmarkletCode,
  decodeBookmarkletHash,
  MAX_BOOKMARKLET_HTML_BYTES
} from './bookmarklet.js';
import {
  getStoredWorkerPreference,
  setWorkerUrl,
  getTheme,
  setTheme,
  getBookmarkletFallbackMode,
  setBookmarkletFallbackMode,
  getHistory,
  addHistoryEntry,
  removeHistoryEntry,
  clearHistory
} from './storage.js';
import {
  getElements,
  applyTheme,
  renderAppVersion,
  setActiveTab,
  updateWorkerIndicator,
  setLoading,
  showStatus,
  clearStatus,
  showCorsHelp,
  hideCorsHelp,
  showDownloadAuthRecovery,
  showWorkerBlockedHelp,
  hideWorkerBlockedHelp,
  renderResults,
  applyResultsFilter,
  flashButtonLabel,
  copyTextToClipboard,
  setDocumentReferrerPolicy,
  openPreviewModal,
  showPreviewFallbackNote,
  closePreviewModal,
  openWorkerModal,
  closeWorkerModal,
  setWorkerTestStatus,
  openBookmarkletModal,
  updateBookmarkletCode,
  closeBookmarkletModal,
  openHistoryDrawer,
  closeHistoryDrawer,
  renderHistory
} from './ui.js';

function resolveInitialTheme(storedTheme) {
  if (storedTheme === 'light' || storedTheme === 'dark') {
    return storedTheme;
  }
  try {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // Default to light below
  }
  return 'light';
}

function resolveInitialWorkerUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const queryWorker = params.get('worker');
    if (queryWorker && queryWorker.trim()) {
      const trimmed = queryWorker.trim();
      if (trimmed.toLowerCase() === 'direct') return '';
      const normalized = normalizeHttpUrl(trimmed);
      if (normalized) return normalized.replace(/\/+$/, '');
    }
  } catch {
    // Ignore URL search parsing errors
  }

  const storedPref = getStoredWorkerPreference();
  if (storedPref !== null) {
    if (storedPref === '') return '';
    const normalized = normalizeHttpUrl(storedPref);
    if (normalized) return normalized.replace(/\/+$/, '');
  }

  const configWorker = window.PULL_TAB_CONFIG?.workerUrl;
  if (typeof configWorker === 'string' && configWorker.trim()) {
    const normalized = normalizeHttpUrl(configWorker.trim());
    if (normalized) return normalized.replace(/\/+$/, '');
  }

  return '';
}

function formatProgressText(progress) {
  const loaded = Number(progress?.loaded) || 0;
  const total = Number(progress?.total) || 0;
  const loadedText = formatBytes(loaded) || `${loaded} B`;

  if (total > 0 && Number.isFinite(progress?.percent)) {
    const pct = Math.min(100, Math.max(0, Math.round(progress.percent)));
    const totalText = formatBytes(total) || `${total} B`;
    return `${pct}% (${loadedText} / ${totalText})`;
  }
  return `Downloading ${loadedText}…`;
}

function initApp() {
  const els = getElements();
  const initialWorkerUrl = resolveInitialWorkerUrl();
  const client = new PullTabClient({ workerUrl: initialWorkerUrl });

  const state = {
    currentPageUrl: '',
    isExtracting: false
  };

  applyTheme(els, resolveInitialTheme(getTheme()));
  renderAppVersion(els, APP_VERSION, window.PULL_TAB_CONFIG?.buildSha || '');
  updateWorkerIndicator(els, client.getWorkerUrl());
  setActiveTab(els, 'url');

  const cardHandlers = {
    onPreview(video) {
      const streamUrl = client.getStreamUrl(video.url, state.currentPageUrl);
      const opened = openPreviewModal(els, streamUrl, video.title || video.filename, video.url);
      if (!opened) {
        showStatus(els, 'Cannot preview an invalid stream URL.', 'error');
      }
    },

    async onDownload(video, { downloadBtn, progressEl, recoveryEl }) {
      downloadBtn.disabled = true;
      progressEl.hidden = false;
      delete progressEl.dataset.state;
      progressEl.textContent = 'Starting download…';
      if (recoveryEl) {
        recoveryEl.hidden = true;
        recoveryEl.replaceChildren();
      }

      try {
        const outcome = await client.downloadVideo(video, {
          referer: state.currentPageUrl,
          onProgress(progress) {
            progressEl.textContent = formatProgressText(progress);
          }
        });

        if (outcome?.cancelled) {
          progressEl.textContent = 'Save cancelled';
        } else if (outcome?.streamedToDisk) {
          progressEl.textContent = outcome?.directBypass
            ? '100% · Saved directly from browser'
            : '100% · Saved directly to disk';
        } else if (outcome?.streamedDirect) {
          progressEl.textContent = 'Streaming download started in browser';
        } else if (outcome?.fallback) {
          progressEl.textContent = 'Opened direct download';
        } else if (outcome?.directBypass) {
          progressEl.textContent = '100% · Downloaded directly from browser';
        } else {
          progressEl.textContent = '100% · Download complete';
        }
      } catch (err) {
        progressEl.dataset.state = 'error';
        const blockedCode = err?.upstreamStatus || err?.status;
        const isUpstreamRestricted =
          blockedCode === 403 || blockedCode === 401 || blockedCode === 410;
        if (isUpstreamRestricted && recoveryEl) {
          progressEl.textContent =
            blockedCode === 410
              ? 'Worker got HTTP 410 (IP-locked or expired token).'
              : `Worker download blocked (HTTP ${blockedCode}).`;
          showDownloadAuthRecovery(recoveryEl, video, state.currentPageUrl, {
            statusCode: blockedCode,
            async onCopyYtdlp(command, button) {
              const copied = await copyTextToClipboard(command);
              if (copied) {
                flashButtonLabel(button, 'Copied');
              } else {
                showStatus(els, 'Unable to copy yt-dlp command to clipboard.', 'warning');
              }
            }
          });
        } else {
          progressEl.textContent = err?.message || 'Download failed';
        }
      } finally {
        downloadBtn.disabled = Boolean(video?.drm);
      }
    },

    async onCopy(url, button) {
      const copied = await copyTextToClipboard(url);
      if (copied) {
        flashButtonLabel(button, 'Copied');
      } else {
        showStatus(els, 'Unable to copy link to clipboard.', 'warning');
      }
    },

    async onCopyFfmpeg(command, button) {
      const copied = await copyTextToClipboard(command);
      if (copied) {
        flashButtonLabel(button, 'Copied');
      } else {
        showStatus(els, 'Unable to copy ffmpeg command to clipboard.', 'warning');
      }
    },

    async onScanEmbed(embed) {
      const embedUrl = normalizeHttpUrl(embed?.url || '');
      if (!embedUrl) {
        showStatus(els, 'Cannot scan an invalid embed URL.', 'error');
        return;
      }
      setActiveTab(els, 'url');
      els.urlInput.value = embedUrl;
      await runUrlExtraction(embedUrl, {
        referer: state.currentPageUrl,
        isEmbedScan: true,
      });
    }
  };

  function refreshHistory(entries = getHistory()) {
    renderHistory(els, entries, els.historySearchInput.value, {
      async onRerun(entry) {
        closeHistoryDrawer(els);
        setActiveTab(els, 'url');
        els.urlInput.value = entry.url || '';
        await runUrlExtraction(entry.url || '');
      },
      onDelete(entry) {
        const updated = removeHistoryEntry(entry.id);
        refreshHistory(updated);
      }
    });
  }

  async function runUrlExtraction(rawUrl, { referer = '', isEmbedScan = false } = {}) {
    if (state.isExtracting) return;
    const trimmed = String(rawUrl || '').trim();

    state.isExtracting = true;
    hideCorsHelp(els);
    hideWorkerBlockedHelp(els);
    setLoading(els, true, 'url');
    showStatus(els, isEmbedScan ? 'Scanning embed with parent Referer…' : 'Scanning target for media streams…', 'info');

    try {
      const result = await client.analyzeUrl(trimmed, {
        referer,
        onStatus(msg) {
          if (msg) showStatus(els, msg, 'info');
        }
      });

      const resolvedPageUrl = result.pageUrl || normalizeHttpUrl(trimmed) || trimmed;
      state.currentPageUrl = resolvedPageUrl;

      renderResults(els, result, cardHandlers);

      const videoCount = Array.isArray(result.videos) ? result.videos.length : 0;
      const embedCount = Array.isArray(result.embeds) ? result.embeds.length : 0;

      const updatedHistory = addHistoryEntry({
        url: resolvedPageUrl,
        title: result.pageTitle || resolvedPageUrl,
        videoCount,
        mode: result.mode || (client.hasWorker() ? 'worker' : 'direct')
      });
      refreshHistory(updatedHistory);

      if (videoCount + embedCount > 0) {
        showStatus(
          els,
          `Found ${videoCount} stream${videoCount === 1 ? '' : 's'} and ${embedCount} embed${embedCount === 1 ? '' : 's'}.`,
          'success'
        );
      } else if (result.fetchMeta?.suspectedBlock) {
        showWorkerBlockedHelp(els, result.fetchMeta);
        showStatus(
          els,
          'Target site appears to have blocked the Worker fetch. Try Paste HTML Source instead.',
          'warning'
        );
      } else if (isEmbedScan) {
        showStatus(
          els,
          'Embed loaded, but no streams were found. Try opening the embed directly and running the 1-Tap Bookmarklet.',
          'info'
        );
      } else {
        showStatus(els, 'Page loaded, but no HTML5 videos, HLS playlists, or embeds were found.', 'info');
      }
    } catch (err) {
      if (err?.code === 'CORS_BLOCKED') {
        showCorsHelp(els);
        showStatus(
          els,
          'Direct browser fetch was blocked by CORS. Configure a Worker proxy or paste the HTML source.',
          'warning'
        );
      } else if (err?.code === 'INVALID_URL') {
        showStatus(
          els,
          err.message || 'Invalid URL. Please enter a complete http:// or https:// URL.',
          'error'
        );
      } else if (err?.code === 'HTTP_ERROR') {
        showStatus(
          els,
          err.message || `Target responded with HTTP ${err.status || 'error'}.`,
          'error'
        );
      } else {
        showStatus(
          els,
          err?.message || 'Extraction failed. Check the target URL and try again.',
          'error'
        );
      }
    } finally {
      state.isExtracting = false;
      setLoading(els, false, 'url');
    }
  }

  // Theme Toggle
  els.themeToggleBtn.addEventListener('click', () => {
    const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyTheme(els, next);
  });

  // Tabs
  els.tabUrl.addEventListener('click', () => {
    setActiveTab(els, 'url');
    els.urlInput.focus();
  });

  els.tabHtml.addEventListener('click', () => {
    hideWorkerBlockedHelp(els);
    setActiveTab(els, 'html');
    els.htmlSourceInput.focus();
  });

  // Paste & Clear URL
  els.pasteBtn.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
        throw new Error('Clipboard API unavailable');
      }
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        els.urlInput.value = text;
        clearStatus(els);
      } else {
        showStatus(els, 'Clipboard is empty.', 'info');
      }
    } catch {
      showStatus(els, 'Clipboard access was denied — paste manually with Ctrl+V or Cmd+V.', 'warning');
    } finally {
      els.urlInput.focus();
    }
  });

  els.clearUrlBtn.addEventListener('click', () => {
    els.urlInput.value = '';
    hideCorsHelp(els);
    hideWorkerBlockedHelp(els);
    clearStatus(els);
    els.urlInput.focus();
  });

  // Extract URL Form
  els.extractForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    await runUrlExtraction(els.urlInput.value);
  });

  // Extract HTML Form
  els.htmlForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (state.isExtracting) return;

    const htmlSource = els.htmlSourceInput.value;
    const rawBaseUrl = els.htmlBaseUrlInput.value.trim();

    if (!htmlSource.trim()) {
      showStatus(els, 'Paste raw HTML source before extracting.', 'error');
      els.htmlSourceInput.focus();
      return;
    }

    let safeBaseUrl = '';
    if (rawBaseUrl) {
      const normalized = normalizeHttpUrl(rawBaseUrl);
      if (!normalized) {
        showStatus(els, 'Base URL must be a valid http:// or https:// URL.', 'error');
        els.htmlBaseUrlInput.focus();
        return;
      }
      safeBaseUrl = normalized;
    }

    state.isExtracting = true;
    hideCorsHelp(els);
    hideWorkerBlockedHelp(els);
    setLoading(els, true, 'html');

    try {
      const baseResult = client.analyzeHtmlSource(htmlSource, safeBaseUrl);
      const result = await client.enrichExtractedResult(baseResult, {
        onStatus(msg) {
          if (msg) showStatus(els, msg, 'info');
        }
      });
      state.currentPageUrl = result.pageUrl || safeBaseUrl || '';
      renderResults(els, result, cardHandlers);

      const videoCount = Array.isArray(result.videos) ? result.videos.length : 0;
      const embedCount = Array.isArray(result.embeds) ? result.embeds.length : 0;
      showStatus(
        els,
        `Extracted ${videoCount} stream${videoCount === 1 ? '' : 's'} and ${embedCount} embed${embedCount === 1 ? '' : 's'} from HTML source.`,
        videoCount + embedCount > 0 ? 'success' : 'info'
      );
    } catch (err) {
      showStatus(els, err?.message || 'Unable to parse HTML source.', 'error');
    } finally {
      state.isExtracting = false;
      setLoading(els, false, 'html');
    }
  });

  // CORS & Worker-Block Helper Actions
  els.corsOpenWorkerBtn.addEventListener('click', () => {
    openWorkerModal(els, client.getWorkerUrl());
  });

  els.corsSwitchHtmlBtn.addEventListener('click', () => {
    const enteredUrl = els.urlInput.value.trim();
    hideCorsHelp(els);
    setActiveTab(els, 'html');
    if (enteredUrl) {
      els.htmlBaseUrlInput.value = enteredUrl;
    }
    els.htmlSourceInput.focus();
  });

  if (els.workerBlockedSwitchHtmlBtn) {
    els.workerBlockedSwitchHtmlBtn.addEventListener('click', () => {
      const enteredUrl = els.urlInput.value.trim();
      hideWorkerBlockedHelp(els);
      setActiveTab(els, 'html');
      if (enteredUrl && normalizeHttpUrl(enteredUrl)) {
        els.htmlBaseUrlInput.value = normalizeHttpUrl(enteredUrl);
      }
      els.htmlSourceInput.focus();
    });
  }

  // 1-Tap Bookmarklet Modal
  const handleOpenBookmarklet = () => {
    const mode = getBookmarkletFallbackMode();
    const code = buildBookmarkletCode(window.location.href, { blockedFallback: mode });
    openBookmarkletModal(els, code, mode);
  };

  const handleFallbackModeChange = (nextMode) => {
    const savedMode = setBookmarkletFallbackMode(nextMode);
    const code = buildBookmarkletCode(window.location.href, { blockedFallback: savedMode });
    updateBookmarkletCode(els, code);
  };

  if (els.bookmarkletModeAuto) {
    els.bookmarkletModeAuto.addEventListener('change', () => {
      if (els.bookmarkletModeAuto.checked) {
        handleFallbackModeChange('auto');
      }
    });
  }
  if (els.bookmarkletModeBar) {
    els.bookmarkletModeBar.addEventListener('change', () => {
      if (els.bookmarkletModeBar.checked) {
        handleFallbackModeChange('bar');
      }
    });
  }

  if (els.openBookmarkletBtn) {
    els.openBookmarkletBtn.addEventListener('click', handleOpenBookmarklet);
  }
  if (els.workerBlockedBookmarkletBtn) {
    els.workerBlockedBookmarkletBtn.addEventListener('click', handleOpenBookmarklet);
  }
  if (els.footerBookmarkletBtn) {
    els.footerBookmarkletBtn.addEventListener('click', handleOpenBookmarklet);
  }

  if (els.bookmarkletCloseBtn) {
    els.bookmarkletCloseBtn.addEventListener('click', () => {
      closeBookmarkletModal(els);
    });
  }
  if (els.bookmarkletModal) {
    els.bookmarkletModal.addEventListener('click', (event) => {
      if (event.target === els.bookmarkletModal) {
        closeBookmarkletModal(els);
      }
    });
  }
  if (els.bookmarkletCopyBtn) {
    els.bookmarkletCopyBtn.addEventListener('click', async () => {
      const code = els.bookmarkletCodePreview?.value || '';
      if (!code) return;
      const copied = await copyTextToClipboard(code);
      if (copied) {
        flashButtonLabel(els.bookmarkletCopyBtn, 'Copied');
      } else {
        els.bookmarkletCodePreview?.select();
        showStatus(els, 'Unable to copy automatically — copy the selected code manually.', 'warning');
      }
    });
  }
  if (els.bookmarkletDragLink) {
    els.bookmarkletDragLink.addEventListener('click', async (event) => {
      event.preventDefault();
      const code = els.bookmarkletCodePreview?.value || '';
      if (code && await copyTextToClipboard(code)) {
        flashButtonLabel(els.bookmarkletCopyBtn, 'Copied');
        showStatus(els, 'Drag this link to your bookmarks bar on desktop — code also copied for mobile.', 'info');
      }
    });
  }

  // Results Filter Bar
  els.resultsFilterBar.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-filter]');
    if (!btn) return;
    applyResultsFilter(els, btn.dataset.filter);
  });

  // Preview Modal
  els.previewCloseBtn.addEventListener('click', () => {
    closePreviewModal(els);
  });

  els.previewModal.addEventListener('click', (event) => {
    if (event.target === els.previewModal) {
      closePreviewModal(els);
    }
  });

  els.previewVideo.addEventListener('loadeddata', () => {
    if (els.previewModal.hidden) return;
    const stage = els.previewVideo.dataset.fallbackStage || '';
    if (stage === 'direct-no-ref' || stage === 'direct-default') {
      els.previewNote.textContent = 'Playing directly from your browser (bypassed Worker proxy).';
      els.previewNote.hidden = false;
    }
  });

  els.previewVideo.addEventListener('error', () => {
    if (els.previewModal.hidden || !els.previewVideo.getAttribute('src')) return;

    const stage = els.previewVideo.dataset.fallbackStage || '';
    const directUrl = els.previewVideo.dataset.directUrl || '';

    if (stage === 'primary' && directUrl) {
      els.previewVideo.dataset.fallbackStage = 'direct-no-ref';
      els.previewNote.textContent = 'Worker stream unavailable — retrying directly from your browser…';
      els.previewNote.hidden = false;
      els.previewVideo.removeAttribute('src');
      setDocumentReferrerPolicy('no-referrer');
      els.previewVideo.src = directUrl;
      els.previewVideo.load();
      return;
    }

    if (stage === 'direct-no-ref' && directUrl && client.hasWorker()) {
      els.previewVideo.dataset.fallbackStage = 'direct-default';
      els.previewVideo.removeAttribute('src');
      setDocumentReferrerPolicy('strict-origin-when-cross-origin');
      els.previewVideo.src = directUrl;
      els.previewVideo.load();
      return;
    }

    els.previewVideo.dataset.fallbackStage = 'exhausted';
    setDocumentReferrerPolicy('strict-origin-when-cross-origin');
    showPreviewFallbackNote(
      els,
      directUrl,
      'Unable to play this video inside the modal (the host may block proxied streams, require the original page Referer, or use an unsupported codec).'
    );
  });

  // Worker Settings Modal
  els.workerStatusBtn.addEventListener('click', () => {
    openWorkerModal(els, client.getWorkerUrl());
  });

  els.workerCloseBtn.addEventListener('click', () => {
    closeWorkerModal(els);
  });

  els.workerModal.addEventListener('click', (event) => {
    if (event.target === els.workerModal) {
      closeWorkerModal(els);
    }
  });

  els.workerTestBtn.addEventListener('click', async () => {
    const raw = els.workerUrlInput.value.trim();
    if (!raw) {
      setWorkerTestStatus(els, 'Enter a Worker URL to test.', 'error');
      return;
    }
    const normalized = normalizeHttpUrl(raw);
    if (!normalized) {
      setWorkerTestStatus(els, 'Worker URL must use http:// or https://.', 'error');
      return;
    }

    els.workerTestBtn.disabled = true;
    setWorkerTestStatus(els, 'Testing connection…', '');

    try {
      const res = await client.testWorkerConnection(normalized.replace(/\/+$/, ''));
      if (res?.ok) {
        const svc = res.service || 'pull-tab-worker';
        const ver = res.version ? ` v${res.version}` : '';
        setWorkerTestStatus(els, `Connected (${svc}${ver})`, 'ok');
      } else {
        setWorkerTestStatus(els, res?.error || 'Connection failed.', 'error');
      }
    } catch (err) {
      setWorkerTestStatus(els, err?.message || 'Connection failed.', 'error');
    } finally {
      els.workerTestBtn.disabled = false;
    }
  });

  els.workerSaveBtn.addEventListener('click', () => {
    const raw = els.workerUrlInput.value.trim();
    if (!raw) {
      setWorkerUrl('');
      client.setWorkerUrl('');
      updateWorkerIndicator(els, '');
      closeWorkerModal(els);
      showStatus(els, 'Switched to Direct Mode.', 'info');
      return;
    }

    const normalized = normalizeHttpUrl(raw);
    if (!normalized) {
      setWorkerTestStatus(els, 'Invalid Worker URL. Must begin with http:// or https://.', 'error');
      return;
    }

    const clean = normalized.replace(/\/+$/, '');
    const saved = setWorkerUrl(clean);
    client.setWorkerUrl(saved);
    updateWorkerIndicator(els, client.getWorkerUrl());
    closeWorkerModal(els);
    hideCorsHelp(els);
    hideWorkerBlockedHelp(els);
    showStatus(els, 'Worker proxy URL saved.', 'success');
  });

  els.workerResetBtn.addEventListener('click', () => {
    els.workerUrlInput.value = '';
    setWorkerUrl('');
    client.setWorkerUrl('');
    updateWorkerIndicator(els, '');
    setWorkerTestStatus(els, 'Reset to Direct Mode.', '');
  });

  // History Drawer
  els.historyToggleBtn.addEventListener('click', () => {
    refreshHistory();
    openHistoryDrawer(els);
  });

  els.historyCloseBtn.addEventListener('click', () => {
    closeHistoryDrawer(els);
  });

  els.historyDrawer.addEventListener('click', (event) => {
    if (event.target === els.historyDrawer) {
      closeHistoryDrawer(els);
    }
  });

  els.historySearchInput.addEventListener('input', () => {
    refreshHistory();
  });

  els.historyClearBtn.addEventListener('click', () => {
    clearHistory();
    refreshHistory([]);
  });

  // Global Escape handler
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (!els.previewModal.hidden) {
      closePreviewModal(els);
      return;
    }
    if (els.bookmarkletModal && !els.bookmarkletModal.hidden) {
      closeBookmarkletModal(els);
      return;
    }
    if (!els.workerModal.hidden) {
      closeWorkerModal(els);
      return;
    }
    if (!els.historyDrawer.hidden) {
      closeHistoryDrawer(els);
    }
  });

  async function ingestBookmarkletHtml(html, pageUrl) {
    const safeUrl = normalizeHttpUrl(pageUrl);
    if (!safeUrl || typeof html !== 'string' || !html.trim() || html.length > MAX_BOOKMARKLET_HTML_BYTES) {
      showStatus(els, 'Bookmarklet payload was empty or invalid. Try Paste HTML Source instead.', 'warning');
      return;
    }

    hideCorsHelp(els);
    hideWorkerBlockedHelp(els);
    setActiveTab(els, 'url');
    els.urlInput.value = safeUrl;

    try {
      const baseResult = client.analyzeHtmlSource(html, safeUrl);
      const result = await client.enrichExtractedResult(baseResult, {
        onStatus(msg) {
          if (msg) showStatus(els, msg, 'info');
        }
      });
      const resolvedPageUrl = result.pageUrl || safeUrl;
      state.currentPageUrl = resolvedPageUrl;

      renderResults(els, { ...result, mode: 'bookmarklet' }, cardHandlers);

      const videoCount = Array.isArray(result.videos) ? result.videos.length : 0;
      const embedCount = Array.isArray(result.embeds) ? result.embeds.length : 0;

      const updatedHistory = addHistoryEntry({
        url: resolvedPageUrl,
        title: result.pageTitle || resolvedPageUrl,
        videoCount,
        mode: 'bookmarklet'
      });
      refreshHistory(updatedHistory);

      if (videoCount + embedCount > 0) {
        showStatus(
          els,
          `Found ${videoCount} stream${videoCount === 1 ? '' : 's'} and ${embedCount} embed${embedCount === 1 ? '' : 's'} via Bookmarklet.`,
          'success'
        );
      } else {
        showStatus(els, 'Bookmarklet received page HTML, but no HTML5 videos, HLS playlists, or embeds were found.', 'info');
      }
    } catch (err) {
      showStatus(els, err?.message || 'Unable to parse bookmarklet HTML.', 'error');
    }
  }

  function initBookmarkletReceiver() {
    const rawHash = window.location.hash || '';
    const isBookmarkletLaunch = rawHash === '#bookmarklet' || rawHash.startsWith('#bookmarklet-data=');
    if (!isBookmarkletLaunch) return;

    try {
      history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    } catch {
      // Ignore history replace failures
    }

    const fallbackPayload = decodeBookmarkletHash(rawHash);
    const hasOpener = Boolean(window.opener && !window.opener.closed);

    if (hasOpener) {
      let handled = false;
      let fallbackTimer = 0;

      const cleanup = () => {
        window.removeEventListener('message', onBookmarkletMessage);
        if (fallbackTimer) {
          clearTimeout(fallbackTimer);
          fallbackTimer = 0;
        }
      };

      const onBookmarkletMessage = (event) => {
        if (handled) return;
        if (event.source !== window.opener) return;
        if (!event.data || event.data.type !== 'pulltab:html') return;

        handled = true;
        cleanup();
        ingestBookmarkletHtml(event.data.html, event.data.url);
      };

      window.addEventListener('message', onBookmarkletMessage);
      showStatus(els, 'Receiving page HTML from bookmarklet…', 'info');

      try {
        window.opener.postMessage({ type: 'pulltab:ready' }, '*');
      } catch {
        // Ignore postMessage failures; timer will handle fallback
      }

      fallbackTimer = setTimeout(() => {
        if (handled) return;
        handled = true;
        cleanup();
        if (fallbackPayload) {
          ingestBookmarkletHtml(fallbackPayload.html, fallbackPayload.url);
        } else {
          showStatus(
            els,
            'Could not receive HTML from the source tab. Try copying the page source into Paste HTML Source.',
            'warning'
          );
        }
      }, 1200);
    } else if (fallbackPayload) {
      ingestBookmarkletHtml(fallbackPayload.html, fallbackPayload.url);
    } else {
      showStatus(
        els,
        'Opened via bookmarklet without tab access. Try Paste HTML Source instead.',
        'warning'
      );
    }
  }

  refreshHistory();
  initBookmarkletReceiver();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
