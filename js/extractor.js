/**
 * Pull-Tab pure browser-native ES Module media & HTML extractor.
 * Zero dependencies, zero TypeScript.
 */

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'm4a', 'wav', 'ogg']);
const HLS_EXTENSIONS = new Set(['m3u8']);
const SCRIPT_MEDIA_EXTENSIONS = new Set(['mp4', 'webm', 'm3u8', 'mov', 'ogv', 'm4v']);

const MIME_BY_FORMAT = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  ogv: 'video/ogg',
  ogg: 'audio/ogg',
  m3u8: 'application/vnd.apple.mpegurl',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
};

const FORMAT_BY_MIME = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-m4v': 'm4v',
  'video/ogg': 'ogv',
  'audio/ogg': 'ogg',
  'application/vnd.apple.mpegurl': 'm3u8',
  'application/x-mpegurl': 'm3u8',
  'audio/mpegurl': 'm3u8',
  'audio/x-mpegurl': 'm3u8',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
};

const SOURCE_PRIORITY = {
  video: 7,
  source: 6,
  'json-ld': 5,
  opengraph: 4,
  twitter: 3,
  'hls-variant': 3,
  'direct-url': 3,
  'worker-media': 3,
  anchor: 2,
  attribute: 2,
  script: 1,
};

const QUALITY_RANKS = {
  '4K': 2160,
  '2160p': 2160,
  '1440p': 1440,
  '1080p': 1080,
  '720p': 720,
  '480p': 480,
  '360p': 360,
  '240p': 240,
  '144p': 144,
};

function hashUrl(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Validate and normalize an HTTP/HTTPS URL against an optional base URL.
 * Rejects javascript:, data:, file:, blob:, etc.
 */
export function normalizeHttpUrl(rawUrl, baseUrl = '') {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed = null;
  const trimmedBase = typeof baseUrl === 'string' ? baseUrl.trim() : '';

  if (trimmedBase) {
    try {
      parsed = new URL(trimmed, trimmedBase);
    } catch {
      parsed = null;
    }
  }

  if (!parsed) {
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  return parsed.href;
}

/**
 * Inspect a URL string to determine if it points directly to a recognized media file.
 */
export function isDirectMediaUrl(urlString) {
  const empty = { isMedia: false, kind: null, format: '' };
  if (typeof urlString !== 'string') return empty;
  const trimmed = urlString.trim();
  if (!trimmed) return empty;

  // Reject explicit non-http/https schemes (e.g. javascript:, file:, data:)
  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return empty;
    }
  }

  let parsed = null;
  try {
    parsed = schemeMatch ? new URL(trimmed) : new URL(trimmed, 'https://pulltab.invalid');
  } catch {
    return empty;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return empty;
  }

  const pathname = (parsed.pathname || '').replace(/\/+$/, '');
  const lastSegment = pathname.split('/').pop() || '';
  const extMatch = lastSegment.match(/\.([a-zA-Z0-9]+)$/);
  if (!extMatch) return empty;

  const ext = extMatch[1].toLowerCase();
  if (HLS_EXTENSIONS.has(ext)) {
    return { isMedia: true, kind: 'hls', format: ext };
  }
  if (VIDEO_EXTENSIONS.has(ext)) {
    return { isMedia: true, kind: 'video', format: ext };
  }
  if (AUDIO_EXTENSIONS.has(ext)) {
    return { isMedia: true, kind: 'audio', format: ext };
  }

  return empty;
}

export function deriveFilenameFromUrl(urlString, formatHint = '') {
  try {
    const parsed = new URL(urlString);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const rawLast = segments.length > 0 ? segments[segments.length - 1] : '';
    let decoded = rawLast;
    try {
      decoded = decodeURIComponent(rawLast);
    } catch {
      decoded = rawLast;
    }
    const clean = decoded.replace(/[\\/"\r\n\0<>|:*?]/g, '_').trim();
    if (clean) {
      if (formatHint && !/\.[a-z0-9]{2,5}$/i.test(clean)) {
        return `${clean}.${formatHint}`;
      }
      return clean;
    }
  } catch {
    // Ignore and use fallback
  }
  return `video.${formatHint || 'mp4'}`;
}

export function inferQuality(width, height, urlString = '', explicitLabel = '') {
  const h = Number(height);
  const w = Number(width);

  if (Number.isFinite(h) && h > 0) {
    if (h >= 2160 || (Number.isFinite(w) && w >= 3840)) return '2160p';
    if (h >= 1440 || (Number.isFinite(w) && w >= 2560)) return '1440p';
    if (h >= 1080 || (Number.isFinite(w) && w >= 1920)) return '1080p';
    if (h >= 720 || (Number.isFinite(w) && w >= 1280)) return '720p';
    if (h >= 480 || (Number.isFinite(w) && w >= 854)) return '480p';
    if (h >= 360 || (Number.isFinite(w) && w >= 640)) return '360p';
    if (h >= 240) return '240p';
    return `${Math.round(h)}p`;
  }

  if (Number.isFinite(w) && w > 0) {
    if (w >= 3840) return '2160p';
    if (w >= 2560) return '1440p';
    if (w >= 1920) return '1080p';
    if (w >= 1280) return '720p';
    if (w >= 854) return '480p';
    if (w >= 640) return '360p';
  }

  const haystack = `${explicitLabel || ''} ${urlString || ''}`;
  const pMatch = haystack.match(/(?:^|[^0-9])(2160p|1440p|1080p|720p|480p|360p|240p|144p)(?:[^0-9a-z]|$)/i);
  if (pMatch) {
    return pMatch[1].toLowerCase();
  }

  if (/(?:^|[^a-z0-9])(4k|uhd)(?:[^a-z0-9]|$)/i.test(haystack)) {
    return '4K';
  }

  const dimMatch = haystack.match(/(?:^|[^0-9])(3840x2160|2560x1440|1920x1080|1280x720|854x480|640x360)(?:[^0-9]|$)/i);
  if (dimMatch) {
    const dim = dimMatch[1].toLowerCase();
    if (dim === '3840x2160') return '2160p';
    if (dim === '2560x1440') return '1440p';
    if (dim === '1920x1080') return '1080p';
    if (dim === '1280x720') return '720p';
    if (dim === '854x480') return '480p';
    if (dim === '640x360') return '360p';
  }

  return '';
}

function getQualityNumericRank(item) {
  if (Number.isFinite(item.height) && item.height > 0) {
    return item.height;
  }
  if (item.quality) {
    if (QUALITY_RANKS[item.quality] !== undefined) {
      return QUALITY_RANKS[item.quality];
    }
    const pVal = parseInt(item.quality, 10);
    if (Number.isFinite(pVal) && pVal > 0) return pVal;
  }
  return 0;
}

function cleanMimeType(rawMime) {
  if (typeof rawMime !== 'string') return '';
  return rawMime.split(';')[0].trim().toLowerCase();
}

export function buildVideoItem({
  url,
  title = '',
  filename = '',
  format = '',
  mimeType = '',
  kind = '',
  quality = '',
  width = null,
  height = null,
  duration = null,
  sizeBytes = null,
  thumbnail = '',
  sourceTag = 'video',
  bandwidth = null,
  _hasExplicitTitle = false,
} = {}) {
  const mediaInfo = isDirectMediaUrl(url);
  const cleanedMime = cleanMimeType(mimeType);
  const resolvedFormat = (
    format
    || mediaInfo.format
    || FORMAT_BY_MIME[cleanedMime]
    || (cleanedMime.startsWith('video/') ? cleanedMime.slice(6) : '')
    || 'mp4'
  ).toLowerCase();

  let resolvedKind = kind;
  if (!resolvedKind) {
    if (mediaInfo.kind === 'hls' || resolvedFormat === 'm3u8' || cleanedMime.includes('mpegurl')) {
      resolvedKind = 'hls';
    } else {
      resolvedKind = 'video';
    }
  } else if (resolvedKind === 'audio') {
    resolvedKind = 'video';
  }

  const resolvedMime = cleanedMime || MIME_BY_FORMAT[resolvedFormat] || '';
  const resolvedFilename = filename || deriveFilenameFromUrl(url, resolvedFormat);
  const numWidth = Number.isFinite(Number(width)) && Number(width) > 0 ? Math.round(Number(width)) : null;
  const numHeight = Number.isFinite(Number(height)) && Number(height) > 0 ? Math.round(Number(height)) : null;
  const numBandwidth = Number.isFinite(Number(bandwidth)) && Number(bandwidth) > 0 ? Math.round(Number(bandwidth)) : null;
  const numSize = Number.isFinite(Number(sizeBytes)) && Number(sizeBytes) >= 0 ? Math.round(Number(sizeBytes)) : null;
  const resolvedQuality = quality || inferQuality(numWidth, numHeight, url);
  const trimmedTitle = typeof title === 'string' ? title.trim() : '';

  const item = {
    id: `vid_${hashUrl(url)}`,
    url,
    title: trimmedTitle || resolvedFilename,
    filename: resolvedFilename,
    format: resolvedFormat,
    mimeType: resolvedMime,
    kind: resolvedKind,
    quality: resolvedQuality,
    width: numWidth,
    height: numHeight,
    duration: typeof duration === 'string' && duration.trim() ? duration.trim() : (Number.isFinite(duration) ? duration : null),
    sizeBytes: numSize,
    thumbnail: typeof thumbnail === 'string' ? thumbnail : '',
    sourceTag,
    bandwidth: numBandwidth,
  };

  Object.defineProperty(item, '_hasExplicitTitle', {
    value: Boolean(_hasExplicitTitle && trimmedTitle),
    enumerable: false,
    writable: true,
    configurable: true,
  });

  return item;
}

export function sortVideoItems(videos) {
  return [...videos].sort((a, b) => {
    const rankA = getQualityNumericRank(a);
    const rankB = getQualityNumericRank(b);

    const tier = (item, rank) => {
      if (item.kind === 'video' && rank >= 720) return 0;
      if (item.kind === 'hls') return 1;
      return 2;
    };

    const tierA = tier(a, rankA);
    const tierB = tier(b, rankB);
    if (tierA !== tierB) return tierA - tierB;

    if (rankA !== rankB) return rankB - rankA;

    const bwA = a.bandwidth || 0;
    const bwB = b.bandwidth || 0;
    if (bwA !== bwB) return bwB - bwA;

    const sizeA = a.sizeBytes || 0;
    const sizeB = b.sizeBytes || 0;
    if (sizeA !== sizeB) return sizeB - sizeA;

    const prioA = SOURCE_PRIORITY[a.sourceTag] || 0;
    const prioB = SOURCE_PRIORITY[b.sourceTag] || 0;
    if (prioA !== prioB) return prioB - prioA;

    return a.url.localeCompare(b.url);
  });
}

export function dedupeVideoItems(items) {
  const byUrl = new Map();

  for (const candidate of items) {
    if (!candidate || !candidate.url) continue;
    const existing = byUrl.get(candidate.url);
    if (!existing) {
      byUrl.set(candidate.url, candidate);
      continue;
    }

    const existingPrio = SOURCE_PRIORITY[existing.sourceTag] || 0;
    const candPrio = SOURCE_PRIORITY[candidate.sourceTag] || 0;

    if (candPrio > existingPrio) {
      existing.sourceTag = candidate.sourceTag;
    }

    if (!existing._hasExplicitTitle && candidate._hasExplicitTitle) {
      existing.title = candidate.title;
      existing._hasExplicitTitle = true;
    } else if ((!existing.title || existing.title === existing.filename) && candidate.title && candidate.title !== candidate.filename) {
      existing.title = candidate.title;
    }

    if (!existing.thumbnail && candidate.thumbnail) existing.thumbnail = candidate.thumbnail;
    if (!existing.duration && candidate.duration) existing.duration = candidate.duration;
    if (!existing.mimeType && candidate.mimeType) existing.mimeType = candidate.mimeType;
    if ((existing.sizeBytes === null || existing.sizeBytes === undefined) && candidate.sizeBytes !== null) {
      existing.sizeBytes = candidate.sizeBytes;
    }
    if ((existing.bandwidth === null || existing.bandwidth === undefined) && candidate.bandwidth !== null) {
      existing.bandwidth = candidate.bandwidth;
    }

    if (candidate.height && (!existing.height || candidate.height > existing.height)) {
      existing.height = candidate.height;
      existing.width = candidate.width || existing.width;
      existing.quality = inferQuality(existing.width, existing.height, existing.url, existing.quality || candidate.quality);
    } else if (!existing.quality && candidate.quality) {
      existing.quality = candidate.quality;
    }

    if (existing.kind !== 'hls' && candidate.kind === 'hls') {
      existing.kind = 'hls';
      existing.format = 'm3u8';
    }
  }

  return Array.from(byUrl.values());
}

function parseStreamInfAttributes(attrText) {
  const attrs = {};
  const regex = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/gi;
  let match;
  while ((match = regex.exec(attrText)) !== null) {
    const key = match[1].toUpperCase();
    const val = match[3] !== undefined ? match[3] : (match[2] || '').trim();
    attrs[key] = val;
  }
  return attrs;
}

/**
 * Parse an HLS master playlist (#EXT-X-STREAM-INF) into sorted VideoItem variants.
 */
export function parseHlsMasterPlaylist(manifestText, baseUrl = '') {
  if (typeof manifestText !== 'string' || !manifestText.trim()) return [];

  const lines = manifestText.split(/\r?\n/);
  const variants = [];
  let pendingAttrs = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      pendingAttrs = parseStreamInfAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    if (pendingAttrs) {
      const resolvedUrl = normalizeHttpUrl(line, baseUrl);
      if (resolvedUrl) {
        let width = null;
        let height = null;
        if (pendingAttrs.RESOLUTION) {
          const resMatch = pendingAttrs.RESOLUTION.match(/^(\d+)x(\d+)$/i);
          if (resMatch) {
            width = parseInt(resMatch[1], 10);
            height = parseInt(resMatch[2], 10);
          }
        }
        const bwRaw = pendingAttrs.BANDWIDTH || pendingAttrs['AVERAGE-BANDWIDTH'];
        const bandwidth = bwRaw ? parseInt(bwRaw, 10) : null;
        const codecs = pendingAttrs.CODECS || '';
        const quality = inferQuality(width, height, resolvedUrl, pendingAttrs.NAME || '');
        const mimeType = codecs
          ? `application/vnd.apple.mpegurl; codecs="${codecs}"`
          : 'application/vnd.apple.mpegurl';

        variants.push(buildVideoItem({
          url: resolvedUrl,
          title: pendingAttrs.NAME || (quality ? `HLS Stream (${quality})` : ''),
          format: 'm3u8',
          mimeType,
          kind: 'hls',
          quality,
          width,
          height,
          bandwidth: Number.isFinite(bandwidth) ? bandwidth : null,
          sourceTag: 'hls-variant',
          _hasExplicitTitle: Boolean(pendingAttrs.NAME || quality),
        }));
      }
      pendingAttrs = null;
    }
  }

  return sortVideoItems(dedupeVideoItems(variants));
}

function detectEmbedProvider(urlString) {
  let host = '';
  try {
    host = new URL(urlString).hostname.toLowerCase();
  } catch {
    return null;
  }

  if (
    host === 'youtu.be'
    || host.endsWith('.youtube.com')
    || host === 'youtube.com'
    || host.endsWith('.youtube-nocookie.com')
    || host === 'youtube-nocookie.com'
  ) {
    return 'YouTube';
  }
  if (host === 'vimeo.com' || host.endsWith('.vimeo.com')) {
    return 'Vimeo';
  }
  if (host === 'dailymotion.com' || host.endsWith('.dailymotion.com') || host === 'dai.ly') {
    return 'Dailymotion';
  }
  if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) {
    return 'Twitch';
  }
  if (host === 'streamable.com' || host.endsWith('.streamable.com')) {
    return 'Streamable';
  }
  if (host === 'wistia.com' || host.endsWith('.wistia.com') || host === 'wistia.net' || host.endsWith('.wistia.net')) {
    return 'Wistia';
  }

  return null;
}

function looksLikeVideoIframe(iframe, urlString) {
  if (iframe.hasAttribute('allowfullscreen') || iframe.hasAttribute('webkitallowfullscreen')) {
    return true;
  }
  const allow = (iframe.getAttribute('allow') || '').toLowerCase();
  if (allow.includes('fullscreen') || allow.includes('autoplay') || allow.includes('picture-in-picture')) {
    return true;
  }
  const metaText = `${iframe.getAttribute('title') || ''} ${iframe.getAttribute('class') || ''} ${iframe.getAttribute('id') || ''}`.toLowerCase();
  if (/\b(video|player|embed|stream)\b/.test(metaText)) {
    return true;
  }
  if (/\/(embed|player|video)\b/i.test(urlString)) {
    return true;
  }
  return false;
}

function parsePositiveInt(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object' && value !== null && 'value' in value) {
    return parsePositiveInt(value.value);
  }
  const str = String(value).trim();
  if (/^\d+(?:\.\d+)?%$/.test(str)) return null;
  const num = parseInt(str, 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function extractUrlStringsFromJsonLdField(field) {
  const results = [];
  if (!field) return results;
  if (typeof field === 'string') {
    results.push(field);
  } else if (Array.isArray(field)) {
    for (const item of field) {
      results.push(...extractUrlStringsFromJsonLdField(item));
    }
  } else if (typeof field === 'object') {
    if (typeof field.url === 'string') results.push(field.url);
    else if (typeof field.contentUrl === 'string') results.push(field.contentUrl);
    else if (typeof field['@id'] === 'string') results.push(field['@id']);
  }
  return results;
}

function isVideoObjectType(typeValue) {
  if (!typeValue) return false;
  const types = Array.isArray(typeValue) ? typeValue : [typeValue];
  return types.some((t) => typeof t === 'string' && /(?:^|\/)VideoObject$/i.test(t.trim()));
}

function collectJsonLdVideoObjects(node, visited = new Set(), out = []) {
  if (!node || typeof node !== 'object') return out;
  if (visited.has(node)) return out;
  visited.add(node);

  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdVideoObjects(item, visited, out);
    }
    return out;
  }

  if (isVideoObjectType(node['@type'])) {
    out.push(node);
  }

  if (Array.isArray(node['@graph'])) {
    collectJsonLdVideoObjects(node['@graph'], visited, out);
  }

  for (const key of Object.keys(node)) {
    if (key === '@graph' || key === '@context') continue;
    const val = node[key];
    if (val && typeof val === 'object') {
      collectJsonLdVideoObjects(val, visited, out);
    }
  }

  return out;
}

function unescapeScriptText(rawText) {
  return rawText
    .replace(/\\u002[fF]/g, '/')
    .replace(/\\x2[fF]/g, '/')
    .replace(/\\+\//g, '/')
    .replace(/\\u0026/g, '&')
    .replace(/\\u003[dD]/g, '=')
    .replace(/\\u003[fF]/g, '?');
}

const CONFIG_URL_KEY_REGEX = /^(src|file|url|hls|mp4|stream|video_?url|contentUrl|source|default)$/i;

function collectConfigMediaEntries(node, visited = new Set(), depth = 0, out = []) {
  if (!node || typeof node !== 'object' || depth > 8) return out;
  if (visited.has(node)) return out;
  visited.add(node);

  if (Array.isArray(node)) {
    for (const item of node) {
      collectConfigMediaEntries(item, visited, depth + 1, out);
    }
    return out;
  }

  const mimeType = typeof node.type === 'string'
    ? node.type
    : (typeof node.mimeType === 'string' ? node.mimeType : (typeof node.mime === 'string' ? node.mime : ''));
  const label = typeof node.label === 'string'
    ? node.label
    : (typeof node.quality === 'string'
      ? node.quality
      : (typeof node.res === 'string' || typeof node.res === 'number' ? String(node.res) : ''));
  const title = typeof node.title === 'string' ? node.title.trim() : '';

  for (const [key, val] of Object.entries(node)) {
    if (typeof val === 'string' && CONFIG_URL_KEY_REGEX.test(key)) {
      out.push({ url: val, mimeType, label, title });
    } else if (val && typeof val === 'object') {
      collectConfigMediaEntries(val, visited, depth + 1, out);
    }
  }

  return out;
}

/**
 * Extract downloadable HTML5/HLS videos and iframe embeds from an HTML document string.
 */
export function extractVideosFromHtml(htmlString, pageUrl = '') {
  const normalizedPageUrl = normalizeHttpUrl(pageUrl) || '';

  if (typeof htmlString !== 'string' || !htmlString.trim()) {
    return {
      pageTitle: '',
      pageUrl: normalizedPageUrl,
      pagePoster: '',
      videos: [],
      embeds: [],
    };
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlString, 'text/html');

  // Respect <base href> if present and valid, falling back to pageUrl
  let effectiveBaseUrl = normalizedPageUrl;
  const baseEl = doc.querySelector('base[href]');
  if (baseEl) {
    const resolvedBase = normalizeHttpUrl(baseEl.getAttribute('href'), normalizedPageUrl);
    if (resolvedBase) {
      effectiveBaseUrl = resolvedBase;
    }
  }

  // Gather OpenGraph & Twitter meta tags in document order
  const metas = Array.from(doc.querySelectorAll('meta'));
  let ogTitle = '';
  let ogImage = '';
  let twitterTitle = '';
  let twitterImage = '';
  let twitterStreamUrl = '';
  let twitterStreamType = '';
  const ogVideos = [];
  let currentOgVideo = null;
  let pendingOgMeta = {};

  for (const meta of metas) {
    const key = (meta.getAttribute('property') || meta.getAttribute('name') || '').trim().toLowerCase();
    const content = (meta.getAttribute('content') || '').trim();
    if (!key || !content) continue;

    if (key === 'og:title' && !ogTitle) {
      ogTitle = content;
    } else if ((key === 'og:image' || key === 'og:image:secure_url' || key === 'og:image:url') && !ogImage) {
      const resolved = normalizeHttpUrl(content, effectiveBaseUrl);
      if (resolved) ogImage = resolved;
    } else if (key === 'twitter:title' && !twitterTitle) {
      twitterTitle = content;
    } else if ((key === 'twitter:image' || key === 'twitter:image:src') && !twitterImage) {
      const resolved = normalizeHttpUrl(content, effectiveBaseUrl);
      if (resolved) twitterImage = resolved;
    } else if (key === 'twitter:player:stream') {
      const resolved = normalizeHttpUrl(content, effectiveBaseUrl);
      if (resolved) twitterStreamUrl = resolved;
    } else if (key === 'twitter:player:stream:content_type') {
      twitterStreamType = content;
    } else if (key === 'og:video' || key === 'og:video:url' || key === 'og:video:secure_url') {
      const resolved = normalizeHttpUrl(content, effectiveBaseUrl);
      if (resolved) {
        if (!currentOgVideo || (currentOgVideo.url !== resolved && key === 'og:video')) {
          currentOgVideo = {
            url: resolved,
            mimeType: pendingOgMeta.mimeType || '',
            width: pendingOgMeta.width || null,
            height: pendingOgMeta.height || null,
          };
          pendingOgMeta = {};
          ogVideos.push(currentOgVideo);
        } else if (currentOgVideo.url !== resolved) {
          const nextEntry = {
            url: resolved,
            mimeType: currentOgVideo.mimeType,
            width: currentOgVideo.width,
            height: currentOgVideo.height,
          };
          currentOgVideo = nextEntry;
          ogVideos.push(nextEntry);
        }
      }
    } else if (key === 'og:video:type') {
      if (currentOgVideo && !currentOgVideo.mimeType) {
        currentOgVideo.mimeType = content;
      } else {
        pendingOgMeta.mimeType = content;
      }
    } else if (key === 'og:video:width') {
      const w = parsePositiveInt(content);
      if (w) {
        if (currentOgVideo && !currentOgVideo.width) currentOgVideo.width = w;
        else pendingOgMeta.width = w;
      }
    } else if (key === 'og:video:height') {
      const h = parsePositiveInt(content);
      if (h) {
        if (currentOgVideo && !currentOgVideo.height) currentOgVideo.height = h;
        else pendingOgMeta.height = h;
      }
    }
  }

  const docTitleEl = doc.querySelector('title');
  const rawDocTitle = docTitleEl ? docTitleEl.textContent.trim() : '';
  const pageTitle = rawDocTitle || ogTitle || twitterTitle || '';

  const videoCandidates = [];
  const embedMap = new Map();

  function addEmbed(rawUrl, providerOverride = '', title = '') {
    const resolved = normalizeHttpUrl(rawUrl, effectiveBaseUrl);
    if (!resolved) return;
    if (embedMap.has(resolved)) return;
    const provider = providerOverride || detectEmbedProvider(resolved) || 'Embed';
    embedMap.set(resolved, {
      id: `emb_${hashUrl(resolved)}`,
      url: resolved,
      provider,
      title: (title || '').trim() || `${provider} Embed`,
    });
  }

  let firstVideoPoster = '';

  // 1. <video> and <source> elements (including lazy/custom attributes)
  const videoElements = Array.from(doc.querySelectorAll('video'));
  const processedSources = new Set();

  for (const videoEl of videoElements) {
    const poster = normalizeHttpUrl(videoEl.getAttribute('poster'), effectiveBaseUrl) || '';
    if (poster && !firstVideoPoster) {
      firstVideoPoster = poster;
    }

    const videoTitle = (
      videoEl.getAttribute('title')
      || videoEl.getAttribute('aria-label')
      || videoEl.getAttribute('data-title')
      || ''
    ).trim();

    const videoWidth = parsePositiveInt(videoEl.getAttribute('width'));
    const videoHeight = parsePositiveInt(videoEl.getAttribute('height'));

    const videoAttrs = [
      { attr: 'src', formatHint: '' },
      { attr: 'data-src', formatHint: '' },
      { attr: 'data-video-url', formatHint: '' },
      { attr: 'data-mp4', formatHint: 'mp4' },
      { attr: 'data-hls', formatHint: 'm3u8' },
    ];

    for (const { attr, formatHint } of videoAttrs) {
      const raw = videoEl.getAttribute(attr);
      if (!raw) continue;
      const resolved = normalizeHttpUrl(raw, effectiveBaseUrl);
      if (!resolved) continue;
      const mediaInfo = isDirectMediaUrl(resolved);
      const urlQuality = inferQuality(null, null, resolved);
      videoCandidates.push(buildVideoItem({
        url: resolved,
        title: videoTitle,
        format: formatHint || mediaInfo.format || '',
        kind: formatHint === 'm3u8' ? 'hls' : (mediaInfo.kind === 'hls' ? 'hls' : 'video'),
        width: urlQuality ? null : videoWidth,
        height: urlQuality ? null : videoHeight,
        quality: urlQuality,
        thumbnail: poster,
        sourceTag: 'video',
        _hasExplicitTitle: Boolean(videoTitle),
      }));
    }

    const childSources = Array.from(videoEl.querySelectorAll('source'));
    for (const sourceEl of childSources) {
      processedSources.add(sourceEl);
      const sourceMime = sourceEl.getAttribute('type') || '';
      const sourceLabel = (
        sourceEl.getAttribute('label')
        || sourceEl.getAttribute('data-quality')
        || sourceEl.getAttribute('res')
        || ''
      ).trim();

      const sourceAttrs = [
        { attr: 'src', formatHint: '' },
        { attr: 'data-src', formatHint: '' },
        { attr: 'data-video-url', formatHint: '' },
        { attr: 'data-mp4', formatHint: 'mp4' },
        { attr: 'data-hls', formatHint: 'm3u8' },
      ];

      for (const { attr, formatHint } of sourceAttrs) {
        const raw = sourceEl.getAttribute(attr);
        if (!raw) continue;
        const resolved = normalizeHttpUrl(raw, effectiveBaseUrl);
        if (!resolved) continue;
        const mediaInfo = isDirectMediaUrl(resolved);
        const explicitQuality = inferQuality(null, null, resolved, sourceLabel);
        videoCandidates.push(buildVideoItem({
          url: resolved,
          title: videoTitle,
          format: formatHint || mediaInfo.format || '',
          mimeType: sourceMime,
          kind: formatHint === 'm3u8' || mediaInfo.kind === 'hls' || sourceMime.toLowerCase().includes('mpegurl') ? 'hls' : 'video',
          quality: explicitQuality,
          thumbnail: poster,
          sourceTag: 'source',
          _hasExplicitTitle: Boolean(videoTitle),
        }));
      }
    }
  }

  // Standalone <source> elements outside <video> and lazy data-video-url/data-mp4/data-hls elements
  for (const el of doc.querySelectorAll('source, [data-video-url], [data-mp4], [data-hls]')) {
    if (processedSources.has(el) || el.tagName.toLowerCase() === 'video') continue;
    const isSource = el.tagName.toLowerCase() === 'source';
    const elMime = isSource ? (el.getAttribute('type') || '') : '';
    const elTitle = (el.getAttribute('title') || el.getAttribute('data-title') || '').trim();

    const attrs = isSource
      ? ['src', 'data-src', 'data-video-url', 'data-mp4', 'data-hls']
      : ['data-video-url', 'data-mp4', 'data-hls'];

    for (const attr of attrs) {
      const raw = el.getAttribute(attr);
      if (!raw) continue;
      const resolved = normalizeHttpUrl(raw, effectiveBaseUrl);
      if (!resolved) continue;
      const formatHint = attr === 'data-mp4' ? 'mp4' : (attr === 'data-hls' ? 'm3u8' : '');
      const mediaInfo = isDirectMediaUrl(resolved);
      if (!isSource || mediaInfo.isMedia || elMime.toLowerCase().startsWith('video/') || elMime.toLowerCase().includes('mpegurl') || formatHint) {
        videoCandidates.push(buildVideoItem({
          url: resolved,
          title: elTitle,
          format: formatHint || mediaInfo.format || '',
          mimeType: elMime,
          kind: formatHint === 'm3u8' || mediaInfo.kind === 'hls' || elMime.toLowerCase().includes('mpegurl') ? 'hls' : 'video',
          sourceTag: isSource ? 'source' : 'attribute',
          _hasExplicitTitle: Boolean(elTitle),
        }));
      }
    }
  }

  // JSON-encoded player data-* attributes (Video.js, JW Player, Plyr, etc.)
  const configAttrNames = [
    'data-setup',
    'data-config',
    'data-sources',
    'data-playlist',
    'data-video',
    'data-jwplayer',
    'data-player-config',
  ];
  for (const el of doc.querySelectorAll(configAttrNames.map((a) => `[${a}]`).join(','))) {
    const elTitle = (el.getAttribute('title') || el.getAttribute('aria-label') || el.getAttribute('data-title') || '').trim();
    const elPoster = normalizeHttpUrl(el.getAttribute('poster') || el.getAttribute('data-poster'), effectiveBaseUrl) || '';

    for (const attr of configAttrNames) {
      const rawVal = el.getAttribute(attr);
      if (!rawVal || !rawVal.trim()) continue;
      const trimmedVal = rawVal.trim();

      const entries = [];
      if (trimmedVal.startsWith('{') || trimmedVal.startsWith('[')) {
        try {
          const parsedConfig = JSON.parse(trimmedVal);
          collectConfigMediaEntries(parsedConfig, new Set(), 0, entries);
        } catch {
          // Non-strict JSON; regex fallback below handles it
        }
      }

      const unescapedAttr = unescapeScriptText(rawVal);
      const qAttrRegex = /(?:["'`])([^"'`\s<>]{1,2000})(?:["'`])/g;
      let qm;
      while ((qm = qAttrRegex.exec(unescapedAttr)) !== null) {
        const token = qm[1];
        if (!/\.(?:mp4|webm|m3u8|mov|ogv|m4v)\/?(?:[?#]|$)/i.test(token)) continue;
        const schemeCheck = token.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
        if (schemeCheck && !/^https?$/i.test(schemeCheck[1])) continue;
        entries.push({ url: token, mimeType: '', label: '', title: '' });
      }
      const absAttrRegex = /https?:\/\/[^\s"'`<>\\)}\]]+\.(?:mp4|webm|m3u8|mov|ogv|m4v)\/?(?:[?#][^\s"'`<>\\)}\]]*)?/gi;
      let am;
      while ((am = absAttrRegex.exec(unescapedAttr)) !== null) {
        entries.push({ url: am[0], mimeType: '', label: '', title: '' });
      }

      for (const entry of entries) {
        const resolved = normalizeHttpUrl(entry.url, effectiveBaseUrl);
        if (!resolved) continue;
        const mediaInfo = isDirectMediaUrl(resolved);
        const cleanedMime = cleanMimeType(entry.mimeType);
        const isVideoMime = cleanedMime.startsWith('video/') || cleanedMime.includes('mpegurl');
        if (!mediaInfo.isMedia && !isVideoMime) continue;

        const explicitQuality = inferQuality(null, null, resolved, entry.label);
        const finalTitle = entry.title || elTitle;
        videoCandidates.push(buildVideoItem({
          url: resolved,
          title: finalTitle,
          format: mediaInfo.format || '',
          mimeType: entry.mimeType || '',
          kind: mediaInfo.kind === 'hls' || cleanedMime.includes('mpegurl') ? 'hls' : 'video',
          quality: explicitQuality,
          thumbnail: elPoster,
          sourceTag: 'attribute',
          _hasExplicitTitle: Boolean(finalTitle),
        }));
      }
    }
  }

  // 2. OpenGraph videos
  for (const og of ogVideos) {
    const cleanedMime = cleanMimeType(og.mimeType);
    const mediaInfo = isDirectMediaUrl(og.url);
    const knownEmbed = detectEmbedProvider(og.url);

    if (cleanedMime === 'text/html' || cleanedMime === 'application/x-shockwave-flash' || (knownEmbed && !mediaInfo.isMedia)) {
      addEmbed(og.url, knownEmbed || 'Embed', ogTitle || pageTitle);
      continue;
    }

    videoCandidates.push(buildVideoItem({
      url: og.url,
      title: ogTitle,
      format: mediaInfo.format || '',
      mimeType: og.mimeType,
      kind: mediaInfo.kind === 'hls' || cleanedMime.includes('mpegurl') ? 'hls' : 'video',
      width: og.width,
      height: og.height,
      thumbnail: ogImage,
      sourceTag: 'opengraph',
      _hasExplicitTitle: Boolean(ogTitle),
    }));
  }

  // 3. Twitter Card stream
  if (twitterStreamUrl) {
    const cleanedMime = cleanMimeType(twitterStreamType);
    const mediaInfo = isDirectMediaUrl(twitterStreamUrl);
    if (cleanedMime !== 'text/html') {
      videoCandidates.push(buildVideoItem({
        url: twitterStreamUrl,
        title: twitterTitle || ogTitle,
        format: mediaInfo.format || '',
        mimeType: twitterStreamType,
        kind: mediaInfo.kind === 'hls' || cleanedMime.includes('mpegurl') ? 'hls' : 'video',
        thumbnail: twitterImage || ogImage,
        sourceTag: 'twitter',
        _hasExplicitTitle: Boolean(twitterTitle || ogTitle),
      }));
    }
  }

  // 4. JSON-LD VideoObject extraction
  let firstJsonLdThumb = '';
  const ldScripts = Array.from(doc.querySelectorAll('script[type]')).filter(
    (s) => (s.getAttribute('type') || '').toLowerCase().includes('ld+json')
  );

  for (const scriptEl of ldScripts) {
    const rawJson = scriptEl.textContent || '';
    if (!rawJson.trim()) continue;
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      continue;
    }

    const videoObjs = collectJsonLdVideoObjects(parsed);
    for (const vo of videoObjs) {
      const voTitle = typeof vo.name === 'string'
        ? vo.name.trim()
        : (typeof vo.headline === 'string' ? vo.headline.trim() : '');
      const thumbCandidates = extractUrlStringsFromJsonLdField(vo.thumbnailUrl);
      let voThumb = '';
      for (const tc of thumbCandidates) {
        const resolvedThumb = normalizeHttpUrl(tc, effectiveBaseUrl);
        if (resolvedThumb) {
          voThumb = resolvedThumb;
          if (!firstJsonLdThumb) firstJsonLdThumb = resolvedThumb;
          break;
        }
      }

      const voWidth = parsePositiveInt(vo.width);
      const voHeight = parsePositiveInt(vo.height);
      const voDuration = typeof vo.duration === 'string' ? vo.duration.trim() : null;
      const voMime = typeof vo.encodingFormat === 'string' ? vo.encodingFormat.trim() : '';

      const contentUrls = extractUrlStringsFromJsonLdField(vo.contentUrl);
      for (const rawContentUrl of contentUrls) {
        const resolved = normalizeHttpUrl(rawContentUrl, effectiveBaseUrl);
        if (!resolved) continue;
        const mediaInfo = isDirectMediaUrl(resolved);
        videoCandidates.push(buildVideoItem({
          url: resolved,
          title: voTitle,
          format: mediaInfo.format || '',
          mimeType: voMime,
          kind: mediaInfo.kind === 'hls' || voMime.toLowerCase().includes('mpegurl') ? 'hls' : 'video',
          width: voWidth,
          height: voHeight,
          duration: voDuration,
          thumbnail: voThumb,
          sourceTag: 'json-ld',
          _hasExplicitTitle: Boolean(voTitle),
        }));
      }

      const embedUrls = extractUrlStringsFromJsonLdField(vo.embedUrl);
      for (const rawEmbedUrl of embedUrls) {
        const resolved = normalizeHttpUrl(rawEmbedUrl, effectiveBaseUrl);
        if (!resolved) continue;
        const mediaInfo = isDirectMediaUrl(resolved);
        if (mediaInfo.isMedia && (mediaInfo.kind === 'video' || mediaInfo.kind === 'hls')) {
          videoCandidates.push(buildVideoItem({
            url: resolved,
            title: voTitle,
            format: mediaInfo.format,
            mimeType: voMime,
            kind: mediaInfo.kind,
            width: voWidth,
            height: voHeight,
            duration: voDuration,
            thumbnail: voThumb,
            sourceTag: 'json-ld',
            _hasExplicitTitle: Boolean(voTitle),
          }));
        } else {
          addEmbed(resolved, '', voTitle);
        }
      }
    }
  }

  // 5. Direct video <a href> links
  for (const anchor of doc.querySelectorAll('a[href]')) {
    const resolved = normalizeHttpUrl(anchor.getAttribute('href'), effectiveBaseUrl);
    if (!resolved) continue;
    const mediaInfo = isDirectMediaUrl(resolved);
    if (!mediaInfo.isMedia || (mediaInfo.kind !== 'video' && mediaInfo.kind !== 'hls')) {
      continue;
    }
    const anchorTitle = (
      anchor.getAttribute('title')
      || anchor.getAttribute('download')
      || anchor.textContent
      || ''
    ).trim();

    videoCandidates.push(buildVideoItem({
      url: resolved,
      title: anchorTitle,
      format: mediaInfo.format,
      kind: mediaInfo.kind,
      sourceTag: 'anchor',
      _hasExplicitTitle: Boolean(anchorTitle && !/^(download|save|link)$/i.test(anchorTitle)),
    }));
  }

  // 6. Inline <script> URLs (escaped and unescaped)
  const nonLdScripts = Array.from(doc.querySelectorAll('script')).filter(
    (s) => !(s.getAttribute('type') || '').toLowerCase().includes('ld+json')
  );

  for (const scriptEl of nonLdScripts) {
    const rawScript = scriptEl.textContent || '';
    if (!rawScript.trim()) continue;

    const unescaped = unescapeScriptText(rawScript);

    // Match quoted strings containing media extensions (handles relative, absolute, and trailing-slash URLs)
    const quotedRegex = /(?:["'`])([^"'`\s<>]{1,2000})(?:["'`])/g;
    let qMatch;
    while ((qMatch = quotedRegex.exec(unescaped)) !== null) {
      const token = qMatch[1];
      if (!/\.(?:mp4|webm|m3u8|mov|ogv|m4v)\/?(?:[?#]|$)/i.test(token)) continue;
      const schemeCheck = token.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
      if (schemeCheck && !/^https?$/i.test(schemeCheck[1])) continue;

      const resolved = normalizeHttpUrl(token, effectiveBaseUrl);
      if (!resolved) continue;
      const mediaInfo = isDirectMediaUrl(resolved);
      if (!mediaInfo.isMedia || !SCRIPT_MEDIA_EXTENSIONS.has(mediaInfo.format)) continue;

      videoCandidates.push(buildVideoItem({
        url: resolved,
        format: mediaInfo.format,
        kind: mediaInfo.kind === 'hls' ? 'hls' : 'video',
        sourceTag: 'script',
      }));
    }

    // Match unquoted absolute http/https media URLs (including trailing-slash URLs)
    const absRegex = /https?:\/\/[^\s"'`<>\\)}\]]+\.(?:mp4|webm|m3u8|mov|ogv|m4v)\/?(?:[?#][^\s"'`<>\\)}\]]*)?/gi;
    let aMatch;
    while ((aMatch = absRegex.exec(unescaped)) !== null) {
      const resolved = normalizeHttpUrl(aMatch[0], effectiveBaseUrl);
      if (!resolved) continue;
      const mediaInfo = isDirectMediaUrl(resolved);
      if (!mediaInfo.isMedia || !SCRIPT_MEDIA_EXTENSIONS.has(mediaInfo.format)) continue;

      videoCandidates.push(buildVideoItem({
        url: resolved,
        format: mediaInfo.format,
        kind: mediaInfo.kind === 'hls' ? 'hls' : 'video',
        sourceTag: 'script',
      }));
    }
  }

  // 7. Embedded <iframe> players
  for (const iframe of doc.querySelectorAll('iframe')) {
    const rawSrc = iframe.getAttribute('src') || iframe.getAttribute('data-src') || '';
    const resolved = normalizeHttpUrl(rawSrc, effectiveBaseUrl);
    if (!resolved) continue;
    const provider = detectEmbedProvider(resolved);
    if (!provider && !looksLikeVideoIframe(iframe, resolved)) continue;
    const iframeTitle = (iframe.getAttribute('title') || iframe.getAttribute('aria-label') || '').trim();
    addEmbed(resolved, provider || 'Embed', iframeTitle);
  }

  const pagePoster = ogImage || twitterImage || firstVideoPoster || firstJsonLdThumb || '';

  // Fill missing poster on extracted videos with pagePoster as fallback if available
  const deduped = dedupeVideoItems(videoCandidates).map((item) => {
    if (!item.thumbnail && pagePoster) {
      item.thumbnail = pagePoster;
    }
    return item;
  });

  return {
    pageTitle,
    pageUrl: normalizedPageUrl,
    pagePoster,
    videos: sortVideoItems(deduped),
    embeds: Array.from(embedMap.values()),
  };
}

/**
 * Format byte count into human-readable string.
 */
export function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || bytes === '') return '';
  const num = Number(bytes);
  if (!Number.isFinite(num) || num < 0) return '';
  if (num === 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = num;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }

  if (idx === 0) return `${Math.round(value)} B`;
  const formatted = value >= 100 ? Math.round(value).toString() : Number(value.toFixed(1)).toString();
  return `${formatted} ${units[idx]}`;
}

/**
 * Format ISO 8601 duration (e.g. "PT1M30S") or numeric seconds into "M:SS" or "H:MM:SS".
 */
export function formatIsoDuration(iso) {
  if (iso === null || iso === undefined || iso === '') return '';

  if (typeof iso === 'number' && Number.isFinite(iso) && iso >= 0) {
    const totalSec = Math.round(iso);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const ss = String(s).padStart(2, '0');
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${ss}`;
    }
    return `${m}:${ss}`;
  }

  const str = String(iso).trim();
  if (!str) return '';

  if (/^\d+:\d{2}(?::\d{2})?$/.test(str)) {
    return str;
  }

  const match = str.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
  if (!match) return str;

  const days = parseInt(match[1] || '0', 10);
  const hours = parseInt(match[2] || '0', 10) + days * 24;
  const minutes = parseInt(match[3] || '0', 10);
  const seconds = Math.round(parseFloat(match[4] || '0'));

  const totalSec = hours * 3600 + minutes * 60 + seconds;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const ss = String(s).padStart(2, '0');

  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  }
  return `${m}:${ss}`;
}
