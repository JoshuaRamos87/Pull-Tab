/**
 * Pull-Tab frontend API & download client.
 * Pure browser-native ES module with zero dependencies.
 */

import {
  normalizeHttpUrl,
  isDirectMediaUrl,
  parseHlsMasterPlaylist,
  extractVideosFromHtml,
  buildVideoItem,
  dedupeVideoItems,
  sortVideoItems,
  deriveFilenameFromUrl,
} from './extractor.js';

const MAX_HLS_EXPANSIONS = 5;
const MAX_PROBE_ITEMS = 8;

function createClientError(message, code, status = null) {
  const error = new Error(message);
  error.code = code;
  if (status !== null && status !== undefined) {
    error.status = status;
  }
  return error;
}

function normalizeWorkerBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const normalized = normalizeHttpUrl(trimmed);
  if (!normalized) return '';
  return normalized.replace(/\/+$/, '');
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  if (typeof AbortController === 'undefined') {
    return fetch(url, options);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function analyzeWorkerHtmlHealth(body, videoCount, embedCount) {
  const raw = typeof body === 'string' ? body : '';
  const bodyBytes = typeof TextEncoder !== 'undefined'
    ? new TextEncoder().encode(raw).length
    : raw.length;

  if (videoCount > 0 || embedCount > 0) {
    return { bodyBytes, suspectedBlock: false, blockReason: null };
  }

  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    (trimmed.length < 256 && !/<(?:!doctype|html|head|body|video|iframe|script|meta)\b/i.test(trimmed))
  ) {
    return { bodyBytes, suspectedBlock: true, blockReason: 'stub' };
  }

  if (
    /(?:cf-turnstile|challenge-platform|just a moment\.\.\.|attention required!\s*\|\s*cloudflare|enable javascript and cookies to continue)/i.test(trimmed)
  ) {
    return { bodyBytes, suspectedBlock: true, blockReason: 'challenge' };
  }

  return { bodyBytes, suspectedBlock: false, blockReason: null };
}

export class PullTabClient {
  constructor({ workerUrl = '' } = {}) {
    this.workerUrl = '';
    this.setWorkerUrl(workerUrl);
  }

  setWorkerUrl(url) {
    this.workerUrl = normalizeWorkerBaseUrl(url);
    return this.workerUrl;
  }

  getWorkerUrl() {
    return this.workerUrl;
  }

  hasWorker() {
    return Boolean(this.workerUrl);
  }

  async testWorkerConnection(workerUrl = this.workerUrl) {
    const base = normalizeWorkerBaseUrl(workerUrl);
    if (!base) {
      return { ok: false, error: 'Invalid Worker URL (must start with http:// or https://).' };
    }

    try {
      const res = await fetchWithTimeout(`${base}/health`, { method: 'GET' }, 8000);
      let data = null;
      try {
        data = await res.json();
      } catch {
        return { ok: false, error: `Invalid JSON response (HTTP ${res.status})` };
      }

      if (!res.ok || !data?.ok) {
        return {
          ok: false,
          error: data?.error || `Worker returned HTTP ${res.status}`,
        };
      }

      return {
        ok: true,
        service: data.service || 'pull-tab-worker',
        version: data.version || '1.0.0',
      };
    } catch (err) {
      return {
        ok: false,
        error: err?.name === 'AbortError'
          ? 'Worker health check timed out.'
          : (err?.message || 'Unable to reach Worker.'),
      };
    }
  }

  getStreamUrl(videoUrl, referer = '') {
    const safeUrl = normalizeHttpUrl(videoUrl);
    if (!safeUrl) return '';
    if (!this.hasWorker()) return safeUrl;

    const params = new URLSearchParams({ url: safeUrl });
    const safeReferer = normalizeHttpUrl(referer);
    if (safeReferer) {
      params.set('referer', safeReferer);
    }
    return `${this.workerUrl}/api/stream?${params.toString()}`;
  }

  getDownloadUrl(videoUrl, filename = '', referer = '') {
    const safeUrl = normalizeHttpUrl(videoUrl);
    if (!safeUrl) return '';
    if (!this.hasWorker()) return safeUrl;

    const params = new URLSearchParams({ url: safeUrl });
    if (typeof filename === 'string' && filename.trim()) {
      params.set('filename', filename.trim());
    }
    const safeReferer = normalizeHttpUrl(referer);
    if (safeReferer) {
      params.set('referer', safeReferer);
    }
    return `${this.workerUrl}/api/download?${params.toString()}`;
  }

  analyzeHtmlSource(htmlString, baseUrl = '') {
    const safeBase = typeof baseUrl === 'string' && baseUrl.trim()
      ? (normalizeHttpUrl(baseUrl) || '')
      : '';
    const extracted = extractVideosFromHtml(htmlString, safeBase);
    return {
      mode: 'paste-html',
      pageTitle: extracted.pageTitle,
      pageUrl: safeBase || extracted.pageUrl || '',
      pagePoster: extracted.pagePoster,
      videos: extracted.videos,
      embeds: extracted.embeds,
    };
  }

  async _fetchTextManifest(manifestUrl, referer = '') {
    if (this.hasWorker()) {
      const params = new URLSearchParams({ url: manifestUrl });
      const safeReferer = normalizeHttpUrl(referer);
      if (safeReferer) {
        params.set('referer', safeReferer);
      }
      const apiUrl = `${this.workerUrl}/api/fetch?${params.toString()}`;
      const res = await fetchWithTimeout(apiUrl, { method: 'GET' }, 10000);
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.kind === 'text' && typeof data.body === 'string') {
        return { text: data.body, finalUrl: data.finalUrl || manifestUrl };
      }
      return null;
    }

    const res = await fetchWithTimeout(manifestUrl, { method: 'GET', mode: 'cors' }, 10000);
    if (!res.ok) return null;
    const text = await res.text();
    return { text, finalUrl: res.url || manifestUrl };
  }

  async _expandHlsItems(videos, referer = '') {
    const hlsItems = videos.filter((v) => v.kind === 'hls').slice(0, MAX_HLS_EXPANSIONS);
    if (hlsItems.length === 0) return videos;

    const expansionByUrl = new Map();
    await Promise.allSettled(
      hlsItems.map(async (item) => {
        try {
          const fetched = await this._fetchTextManifest(item.url, referer);
          if (!fetched || !fetched.text) return;
          const variants = parseHlsMasterPlaylist(fetched.text, fetched.finalUrl);
          if (variants.length > 0) {
            const enriched = variants.map((variant) => {
              if (!variant.thumbnail && item.thumbnail) {
                variant.thumbnail = item.thumbnail;
              }
              return variant;
            });
            expansionByUrl.set(item.url, enriched);
          }
        } catch {
          // Best-effort non-fatal HLS expansion
        }
      })
    );

    if (expansionByUrl.size === 0) return videos;

    const expandedList = [];
    for (const item of videos) {
      const variants = expansionByUrl.get(item.url);
      if (variants && variants.length > 0) {
        expandedList.push(...variants);
      } else {
        expandedList.push(item);
      }
    }

    return sortVideoItems(dedupeVideoItems(expandedList));
  }

  async enrichExtractedResult(result, { onStatus } = {}) {
    if (!result || !Array.isArray(result.videos) || result.videos.length === 0) {
      return result;
    }

    const notify = (msg) => {
      if (typeof onStatus === 'function' && msg) {
        onStatus(msg);
      }
    };

    const referer = normalizeHttpUrl(result.pageUrl || '') || '';
    let videos = result.videos;

    if (videos.some((v) => v.kind === 'hls')) {
      notify('Expanding HLS variants...');
      videos = await this._expandHlsItems(videos, referer);
    }

    if (this.hasWorker() && videos.some((v) => v.kind === 'video')) {
      notify('Probing video file sizes...');
      await this._probeDirectVideos(videos, referer);
    }

    return {
      ...result,
      videos: sortVideoItems(videos),
    };
  }

  async _probeDirectVideos(videos, referer) {
    if (!this.hasWorker()) return videos;

    const targets = videos
      .filter((v) => v.kind === 'video')
      .slice(0, MAX_PROBE_ITEMS);
    if (targets.length === 0) return videos;

    await Promise.allSettled(
      targets.map(async (item) => {
        try {
          const params = new URLSearchParams({ url: item.url });
          if (referer) params.set('referer', referer);
          const probeUrl = `${this.workerUrl}/api/probe?${params.toString()}`;
          const res = await fetchWithTimeout(probeUrl, { method: 'GET' }, 8000);
          if (!res.ok) return;
          const data = await res.json();
          if (!data?.ok) return;

          if (data.contentLength !== null && data.contentLength !== undefined) {
            const bytes = Number(data.contentLength);
            if (Number.isFinite(bytes) && bytes >= 0) {
              item.sizeBytes = Math.round(bytes);
            }
          }
          if (typeof data.contentType === 'string' && data.contentType.trim()) {
            item.mimeType = data.contentType.split(';')[0].trim().toLowerCase();
          }
        } catch {
          // Best-effort probe failure is non-fatal
        }
      })
    );

    return videos;
  }

  async analyzeUrl(rawUrl, { onStatus, referer = '' } = {}) {
    const notify = (msg) => {
      if (typeof onStatus === 'function') {
        onStatus(msg);
      }
    };

    const url = normalizeHttpUrl(rawUrl);
    if (!url) {
      throw createClientError(
        'Please enter a valid http:// or https:// URL.',
        'INVALID_URL'
      );
    }

    const safeReferer = normalizeHttpUrl(referer) || '';
    const mode = this.hasWorker() ? 'worker' : 'direct';
    const directMedia = isDirectMediaUrl(url);

    // Handle direct media URLs immediately (even without a Worker configured)
    if (directMedia.isMedia) {
      if (directMedia.kind === 'hls') {
        notify('Checking HLS master playlist...');
        try {
          const fetched = await this._fetchTextManifest(url, safeReferer);
          if (fetched?.text) {
            const variants = parseHlsMasterPlaylist(fetched.text, fetched.finalUrl);
            if (variants.length > 0) {
              return {
                mode,
                pageTitle: deriveFilenameFromUrl(url, 'm3u8'),
                pageUrl: fetched.finalUrl,
                pagePoster: '',
                videos: variants,
                embeds: [],
              };
            }
          }
        } catch {
          // Fall back to single HLS item below
        }

        const singleHls = buildVideoItem({
          url,
          format: 'm3u8',
          kind: 'hls',
          sourceTag: 'direct-url',
        });
        return {
          mode,
          pageTitle: singleHls.filename,
          pageUrl: url,
          pagePoster: '',
          videos: [singleHls],
          embeds: [],
        };
      }

      const directItem = buildVideoItem({
        url,
        format: directMedia.format,
        kind: 'video',
        sourceTag: 'direct-url',
      });
      const videos = [directItem];
      if (this.hasWorker()) {
        notify('Probing media metadata...');
        await this._probeDirectVideos(videos, safeReferer || url);
      }
      return {
        mode,
        pageTitle: directItem.filename,
        pageUrl: url,
        pagePoster: '',
        videos,
        embeds: [],
      };
    }

    // Worker-backed page extraction
    if (this.hasWorker()) {
      notify('Fetching target via Worker...');
      let res;
      try {
        const fetchParams = new URLSearchParams({ url });
        if (safeReferer) {
          fetchParams.set('referer', safeReferer);
        }
        const fetchEndpoint = `${this.workerUrl}/api/fetch?${fetchParams.toString()}`;
        res = await fetchWithTimeout(fetchEndpoint, { method: 'GET' }, 20000);
      } catch (err) {
        throw createClientError(
          err?.name === 'AbortError'
            ? 'Worker request timed out.'
            : (err?.message || 'Failed to reach Worker.'),
          'FETCH_ERROR'
        );
      }

      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!res.ok) {
        const status = data?.upstreamStatus || res.status;
        throw createClientError(
          data?.error || `Target request failed with HTTP ${status}.`,
          'HTTP_ERROR',
          status
        );
      }

      const finalUrl = normalizeHttpUrl(data?.finalUrl || url) || url;

      if (data?.kind === 'media') {
        const item = buildVideoItem({
          url: finalUrl,
          mimeType: data.contentType || '',
          sizeBytes: data.contentLength !== undefined && data.contentLength !== null
            ? Number(data.contentLength)
            : null,
          sourceTag: 'worker-media',
        });
        return {
          mode: 'worker',
          pageTitle: item.filename,
          pageUrl: finalUrl,
          pagePoster: '',
          videos: [item],
          embeds: [],
        };
      }

      const body = typeof data?.body === 'string' ? data.body : '';
      const contentType = String(data?.contentType || '').toLowerCase();

      if (contentType.includes('mpegurl') || body.trimStart().startsWith('#EXTM3U')) {
        const variants = parseHlsMasterPlaylist(body, finalUrl);
        if (variants.length > 0) {
          return {
            mode: 'worker',
            pageTitle: deriveFilenameFromUrl(finalUrl, 'm3u8'),
            pageUrl: finalUrl,
            pagePoster: '',
            videos: variants,
            embeds: [],
          };
        }
        const singleHls = buildVideoItem({
          url: finalUrl,
          format: 'm3u8',
          kind: 'hls',
          mimeType: contentType || 'application/vnd.apple.mpegurl',
          sourceTag: 'direct-url',
        });
        return {
          mode: 'worker',
          pageTitle: singleHls.filename,
          pageUrl: finalUrl,
          pagePoster: '',
          videos: [singleHls],
          embeds: [],
        };
      }

      notify('Extracting media sources...');
      const extracted = extractVideosFromHtml(body, finalUrl);
      let videos = extracted.videos;

      if (videos.some((v) => v.kind === 'hls')) {
        notify('Expanding HLS variants...');
        videos = await this._expandHlsItems(videos, finalUrl);
      }

      if (videos.some((v) => v.kind === 'video')) {
        notify('Probing video file sizes...');
        await this._probeDirectVideos(videos, finalUrl);
      }

      const sortedVideos = sortVideoItems(videos);
      return {
        mode: 'worker',
        pageTitle: extracted.pageTitle,
        pageUrl: extracted.pageUrl || finalUrl,
        pagePoster: extracted.pagePoster,
        videos: sortedVideos,
        embeds: extracted.embeds,
        fetchMeta: analyzeWorkerHtmlHealth(body, sortedVideos.length, extracted.embeds.length),
      };
    }

    // Direct browser fetch (no Worker)
    notify('Fetching page directly...');
    let res;
    try {
      res = await fetchWithTimeout(url, { method: 'GET', mode: 'cors' }, 15000);
    } catch (err) {
      if (err && err.name === 'TypeError') {
        throw createClientError(
          'Cross-origin request blocked by browser CORS policy. Connect a Worker or use Paste HTML Source.',
          'CORS_BLOCKED'
        );
      }
      throw createClientError(
        err?.name === 'AbortError'
          ? 'Direct request timed out.'
          : (err?.message || 'Failed to fetch target URL.'),
        'FETCH_ERROR'
      );
    }

    if (!res.ok) {
      throw createClientError(
        `Target returned HTTP ${res.status}.`,
        'HTTP_ERROR',
        res.status
      );
    }

    const finalUrl = normalizeHttpUrl(res.url || url) || url;
    const ct = (res.headers.get('content-type') || '').toLowerCase();

    if (ct.startsWith('video/') || ct.startsWith('audio/')) {
      try {
        await res.body?.cancel?.();
      } catch {
        // Ignore stream cancel errors
      }
      const clHeader = res.headers.get('content-length');
      const item = buildVideoItem({
        url: finalUrl,
        mimeType: ct,
        sizeBytes: clHeader ? Number(clHeader) : null,
        sourceTag: 'direct-url',
      });
      return {
        mode: 'direct',
        pageTitle: item.filename,
        pageUrl: finalUrl,
        pagePoster: '',
        videos: [item],
        embeds: [],
      };
    }

    const bodyText = await res.text();
    if (ct.includes('mpegurl') || bodyText.trimStart().startsWith('#EXTM3U')) {
      const variants = parseHlsMasterPlaylist(bodyText, finalUrl);
      if (variants.length > 0) {
        return {
          mode: 'direct',
          pageTitle: deriveFilenameFromUrl(finalUrl, 'm3u8'),
          pageUrl: finalUrl,
          pagePoster: '',
          videos: variants,
          embeds: [],
        };
      }
      const singleHls = buildVideoItem({
        url: finalUrl,
        format: 'm3u8',
        kind: 'hls',
        mimeType: ct || 'application/vnd.apple.mpegurl',
        sourceTag: 'direct-url',
      });
      return {
        mode: 'direct',
        pageTitle: singleHls.filename,
        pageUrl: finalUrl,
        pagePoster: '',
        videos: [singleHls],
        embeds: [],
      };
    }

    notify('Extracting media sources...');
    const extracted = extractVideosFromHtml(bodyText, finalUrl);
    let videos = extracted.videos;
    if (videos.some((v) => v.kind === 'hls')) {
      videos = await this._expandHlsItems(videos, finalUrl);
    }

    return {
      mode: 'direct',
      pageTitle: extracted.pageTitle,
      pageUrl: extracted.pageUrl || finalUrl,
      pagePoster: extracted.pagePoster,
      videos: sortVideoItems(videos),
      embeds: extracted.embeds,
    };
  }

  async downloadVideo(videoItem, { referer = '', onProgress } = {}) {
    const safeUrl = normalizeHttpUrl(videoItem?.url);
    if (!safeUrl) {
      throw createClientError('Invalid video download URL.', 'INVALID_URL');
    }

    const filename = (typeof videoItem?.filename === 'string' && videoItem.filename.trim())
      ? videoItem.filename.trim()
      : deriveFilenameFromUrl(safeUrl, videoItem?.format || '');

    const downloadUrl = this.getDownloadUrl(safeUrl, filename, referer);

    let response;
    try {
      response = await fetch(downloadUrl);
    } catch (err) {
      if (!this.hasWorker() && err && err.name === 'TypeError') {
        const anchor = document.createElement('a');
        anchor.href = safeUrl;
        anchor.download = filename;
        anchor.target = '_blank';
        anchor.rel = 'noopener';
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        return { fallback: true, filename };
      }
      throw createClientError(
        err?.message || 'Failed to download video.',
        'FETCH_ERROR'
      );
    }

    if (!response.ok) {
      throw createClientError(
        `Download failed with HTTP ${response.status}.`,
        'HTTP_ERROR',
        response.status
      );
    }

    const contentLengthHeader = response.headers.get('content-length');
    const parsedTotal = contentLengthHeader ? parseInt(contentLengthHeader, 10) : 0;
    const total = Number.isFinite(parsedTotal) && parsedTotal > 0 ? parsedTotal : 0;
    const startedAt = typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

    const report = (loaded) => {
      if (typeof onProgress !== 'function') return;
      const now = typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();
      const elapsedSec = Math.max((now - startedAt) / 1000, 0.001);
      const speedBps = Math.round(loaded / elapsedSec);
      const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : null;
      onProgress({ loaded, total, percent, speedBps });
    };

    let blob;
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks = [];
      let loaded = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          loaded += value.byteLength;
          report(loaded);
        }
      }

      if (typeof onProgress === 'function') {
        const now = typeof performance !== 'undefined' && typeof performance.now === 'function'
          ? performance.now()
          : Date.now();
        const elapsedSec = Math.max((now - startedAt) / 1000, 0.001);
        onProgress({
          loaded,
          total: total || loaded,
          percent: 100,
          speedBps: Math.round(loaded / elapsedSec),
        });
      }

      const blobType = response.headers.get('content-type')
        || videoItem?.mimeType
        || 'application/octet-stream';
      blob = new Blob(chunks, { type: blobType });
    } else {
      blob = await response.blob();
      report(blob.size);
    }

    const objectUrl = URL.createObjectURL(blob);
    try {
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = filename;
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } finally {
      setTimeout(() => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // Ignore revoke errors
        }
      }, 1000);
    }

    return {
      fallback: false,
      filename,
      sizeBytes: blob.size,
    };
  }
}
