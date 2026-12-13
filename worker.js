/**
 * Pull-Tab Cloudflare Worker (ES Module)
 * Zero-dependency CORS proxy, media probe, stream relay, and download helper
 * for publicly accessible HTML5 media streams.
 */

const SERVICE_NAME = 'pull-tab-worker';
const SERVICE_VERSION = '1.0.0';
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15000;
const MAX_TEXT_BYTES = 5 * 1024 * 1024; // 5 MiB

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const MEDIA_OCTET_EXTENSIONS = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
  '.ogv',
  '.ogg',
  '.mp3',
  '.m4a',
  '.wav',
]);

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Normalize an Origin or URL header into its scheme://host[:port] origin, or ''.
 */
function normalizeOrigin(rawValue) {
  if (typeof rawValue !== 'string') return '';
  const trimmed = rawValue.trim();
  if (!trimmed || trimmed === 'null') return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

/**
 * Parse env.ALLOWED_ORIGIN (single origin or comma-separated list).
 * Returns null when unrestricted ('*' or unset).
 */
function parseAllowedOrigins(env) {
  const raw = typeof env?.ALLOWED_ORIGIN === 'string' ? env.ALLOWED_ORIGIN.trim() : '';
  if (!raw || raw === '*') {
    return null;
  }
  const origins = raw
    .split(',')
    .map((item) => normalizeOrigin(item))
    .filter(Boolean);
  if (origins.length === 0) {
    return null;
  }
  return {
    list: origins,
    set: new Set(origins),
    primary: origins[0],
  };
}

/**
 * Validate incoming Origin (or Referer when Origin is omitted, e.g. <video src> / browser download)
 * whenever ALLOWED_ORIGIN is configured.
 */
function checkAllowedRequestOrigin(request, env) {
  const allowed = parseAllowedOrigins(env);
  if (!allowed) {
    return { ok: true, matchedOrigin: '' };
  }

  const rawOrigin = request.headers.get('origin');
  if (rawOrigin !== null) {
    const reqOrigin = normalizeOrigin(rawOrigin);
    if (!reqOrigin || !allowed.set.has(reqOrigin)) {
      return { ok: false, error: 'Origin not allowed' };
    }
    return { ok: true, matchedOrigin: reqOrigin };
  }

  const refererOrigin = normalizeOrigin(request.headers.get('referer'));
  if (refererOrigin && allowed.set.has(refererOrigin)) {
    return { ok: true, matchedOrigin: refererOrigin };
  }

  return { ok: false, error: 'Missing or disallowed Origin/Referer header' };
}

/**
 * Build mandatory CORS headers for every worker response.
 * @param {Record<string, string>|undefined} env
 * @param {string} [requestOrigin]
 * @returns {Record<string, string>}
 */
function buildCorsHeaders(env, requestOrigin = '') {
  const allowed = parseAllowedOrigins(env);
  let allowOrigin = '*';
  if (allowed) {
    allowOrigin = requestOrigin && allowed.set.has(requestOrigin) ? requestOrigin : allowed.primary;
  }

  const headers = {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Range',
    'Access-Control-Expose-Headers':
      'Content-Disposition, Content-Length, Content-Type, Content-Range, Accept-Ranges',
  };

  if (allowOrigin !== '*') {
    headers['Vary'] = 'Origin';
  }

  return headers;
}

/**
 * Return a JSON response with CORS headers applied.
 */
function jsonResponse(payload, status, env, extraHeaders = {}, isHead = false, requestOrigin = '') {
  const headers = new Headers(buildCorsHeaders(env, requestOrigin));
  headers.set('Content-Type', 'application/json; charset=utf-8');
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (value !== undefined && value !== null) {
      headers.set(key, String(value));
    }
  }
  const body = isHead ? null : JSON.stringify(payload);
  return new Response(body, { status, headers });
}

/**
 * Parse a single numeric IPv4 segment (decimal, 0-prefixed octal, or 0x hex).
 * @param {string} part
 * @returns {number|null}
 */
function parseIpv4Part(part) {
  if (/^0x[0-9a-f]+$/i.test(part)) {
    return Number.parseInt(part, 16);
  }
  if (/^0[0-7]+$/.test(part)) {
    return Number.parseInt(part, 8);
  }
  if (/^(0|[1-9]\d*)$/.test(part)) {
    return Number.parseInt(part, 10);
  }
  return null;
}

/**
 * Parse dotted or integer IPv4 literals into 4 octets, or return null if not an IPv4 literal.
 * @param {string} host
 * @returns {number[]|null}
 */
function parseIpv4Literal(host) {
  if (!host || host.includes(':')) return null;
  const parts = host.split('.');
  if (parts.length < 1 || parts.length > 4) return null;

  const nums = [];
  for (const part of parts) {
    const val = parseIpv4Part(part);
    if (val === null || !Number.isFinite(val) || val < 0 || val > 0xffffffff) {
      return null;
    }
    nums.push(val);
  }

  if (nums.length === 1) {
    const n = nums[0];
    return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  }
  if (nums.length === 2) {
    const [a, b] = nums;
    if (a > 0xff || b > 0xffffff) return null;
    return [a, (b >>> 16) & 0xff, (b >>> 8) & 0xff, b & 0xff];
  }
  if (nums.length === 3) {
    const [a, b, c] = nums;
    if (a > 0xff || b > 0xff || c > 0xffff) return null;
    return [a, b, (c >>> 8) & 0xff, c & 0xff];
  }

  const [a, b, c, d] = nums;
  if (a > 0xff || b > 0xff || c > 0xff || d > 0xff) return null;
  return [a, b, c, d];
}

/**
 * Check whether 4 IPv4 octets fall in any private, loopback, link-local, CGNAT,
 * multicast, or reserved range.
 * @param {number[]} octets
 * @returns {boolean}
 */
function isBlockedIpv4Octets(octets) {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a >= 224) return true; // 224.0.0.0/4 + 240.0.0.0/4
  return false;
}

/**
 * Parse an IPv6 literal (with optional embedded dotted-quad IPv4 tail) into 8 16-bit groups.
 * @param {string} rawHost
 * @returns {number[]|null}
 */
function parseIpv6Groups(rawHost) {
  if (!rawHost.includes(':')) return null;
  let host = rawHost;

  // Handle IPv4-embedded IPv6 tail such as ::ffff:127.0.0.1
  if (host.includes('.')) {
    const lastColon = host.lastIndexOf(':');
    if (lastColon === -1) return null;
    const ipv4Tail = host.slice(lastColon + 1);
    const tailParts = ipv4Tail.split('.');
    if (tailParts.length !== 4) return null;
    const octets = [];
    for (const part of tailParts) {
      if (!/^(0|[1-9]\d*)$/.test(part)) return null;
      const val = Number.parseInt(part, 10);
      if (val < 0 || val > 255) return null;
      octets.push(val);
    }
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    host = `${host.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  let parts;
  if (host.includes('::')) {
    const doubleColonParts = host.split('::');
    if (doubleColonParts.length !== 2) return null;
    const [leftStr, rightStr] = doubleColonParts;
    const left = leftStr ? leftStr.split(':') : [];
    const right = rightStr ? rightStr.split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 0) return null;
    parts = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    parts = host.split(':');
    if (parts.length !== 8) return null;
  }

  const groups = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
    groups.push(Number.parseInt(part, 16));
  }
  return groups;
}

/**
 * Check whether parsed IPv6 groups fall in blocked ranges.
 * @param {number[]} g
 * @returns {boolean}
 */
function isBlockedIpv6Groups(g) {
  // :: (unspecified)
  if (g.every((v) => v === 0)) return true;
  // ::1 (loopback)
  if (g.slice(0, 7).every((v) => v === 0) && g[7] === 1) return true;
  // fc00::/7 (unique local addresses)
  if ((g[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (link-local)
  if ((g[0] & 0xffc0) === 0xfe80) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0xffff
  ) {
    const mappedOctets = [
      (g[6] >>> 8) & 0xff,
      g[6] & 0xff,
      (g[7] >>> 8) & 0xff,
      g[7] & 0xff,
    ];
    return isBlockedIpv4Octets(mappedOctets);
  }

  // ::/96 (IPv4-compatible IPv6)
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0
  ) {
    const compatOctets = [
      (g[6] >>> 8) & 0xff,
      g[6] & 0xff,
      (g[7] >>> 8) & 0xff,
      g[7] & 0xff,
    ];
    return isBlockedIpv4Octets(compatOctets);
  }

  return false;
}

/**
 * Evaluate a hostname against the SSRF blocklist.
 * @param {string} rawHostname
 * @returns {string|null} Rejection reason or null if permitted.
 */
function checkSsrfHostname(rawHostname) {
  let host = rawHostname.trim().toLowerCase();
  host = host.replace(/\.+$/, '');
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  host = host.replace(/\.+$/, '');

  const zoneIndex = host.indexOf('%');
  if (zoneIndex !== -1) {
    host = host.slice(0, zoneIndex);
  }

  if (!host) {
    return 'Empty hostname is not allowed';
  }

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return `Blocked internal hostname: ${host}`;
  }

  const ipv4Octets = parseIpv4Literal(host);
  if (ipv4Octets !== null) {
    if (isBlockedIpv4Octets(ipv4Octets)) {
      return `Blocked private or reserved IPv4 address: ${ipv4Octets.join('.')}`;
    }
    return null;
  }

  if (host.includes(':')) {
    const ipv6Groups = parseIpv6Groups(host);
    if (ipv6Groups === null || isBlockedIpv6Groups(ipv6Groups)) {
      return `Blocked private or reserved IPv6 address: ${host}`;
    }
  }

  return null;
}

/**
 * Validate an external URL (scheme whitelist always enforced; SSRF guard enforced unless ALLOW_LOCAL_TARGETS === 'true').
 * @param {string} rawUrl
 * @param {Record<string, string>|undefined} env
 * @param {string} label
 */
function validateTargetUrl(rawUrl, env, label = 'url') {
  if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
    return { ok: false, status: 400, error: `Missing or empty ${label} parameter` };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, status: 400, error: `Invalid ${label}: malformed URL` };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      status: 400,
      error: `Invalid ${label} scheme "${parsed.protocol}": only http: and https: are allowed`,
    };
  }

  if (!parsed.hostname) {
    return { ok: false, status: 400, error: `Invalid ${label}: missing hostname` };
  }

  const allowLocal = env?.ALLOW_LOCAL_TARGETS === 'true';
  if (!allowLocal) {
    const blockedReason = checkSsrfHostname(parsed.hostname);
    if (blockedReason) {
      return { ok: false, status: 403, error: blockedReason };
    }
  }

  return { ok: true, url: parsed.toString(), parsed };
}

/**
 * Cancel an upstream body stream safely without throwing.
 */
async function cancelBodySafely(response) {
  try {
    if (response?.body) {
      await response.body.cancel?.();
    }
  } catch {
    // Ignore cancellation errors on already-closed or errored streams
  }
}

/**
 * Fetch an upstream URL manually following up to MAX_REDIRECTS hops, validating every redirect Location
 * against the scheme whitelist and SSRF guard.
 */
async function fetchWithValidatedRedirects(
  initialUrl,
  { method = 'GET', headers = {}, timeoutMs = FETCH_TIMEOUT_MS } = {},
  env
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let currentUrl = initialUrl;
  let response = null;

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const hopHeaders = { ...headers };
      const refHeader = hopHeaders['Referer'] || hopHeaders['referer'];
      if (refHeader) {
        const refOrigin = normalizeOrigin(refHeader);
        const hopOrigin = normalizeOrigin(currentUrl);
        if (refOrigin && hopOrigin && refOrigin !== hopOrigin) {
          hopHeaders['Origin'] = refOrigin;
        } else {
          delete hopHeaders['Origin'];
        }
      }

      response = await fetch(currentUrl, {
        method,
        headers: hopHeaders,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        if (!location) {
          return { ok: true, response, finalUrl: currentUrl, controller, timer };
        }

        await cancelBodySafely(response);

        if (hop === MAX_REDIRECTS) {
          clearTimeout(timer);
          return {
            ok: false,
            status: 502,
            error: `Too many redirects (maximum ${MAX_REDIRECTS} hops)`,
          };
        }

        let resolvedLocation;
        try {
          resolvedLocation = new URL(location, currentUrl).toString();
        } catch {
          clearTimeout(timer);
          return {
            ok: false,
            status: 502,
            error: 'Upstream returned an invalid redirect Location header',
          };
        }

        const validation = validateTargetUrl(resolvedLocation, env, 'redirect location');
        if (!validation.ok) {
          clearTimeout(timer);
          return {
            ok: false,
            status: validation.status,
            error: `Redirect target rejected: ${validation.error}`,
          };
        }

        currentUrl = validation.url;
        continue;
      }

      return { ok: true, response, finalUrl: currentUrl, controller, timer };
    }
  } catch (err) {
    clearTimeout(timer);
    await cancelBodySafely(response);
    const timedOut = err?.name === 'AbortError' || controller.signal.aborted;
    return {
      ok: false,
      status: timedOut ? 504 : 502,
      error: timedOut
        ? 'Upstream request timed out'
        : `Upstream request failed: ${err?.message || 'network error'}`,
    };
  }

  clearTimeout(timer);
  return { ok: false, status: 502, error: 'Unexpected redirect loop termination' };
}

/**
 * Determine whether an upstream response represents direct media (video/audio) rather than text/manifest.
 */
function isMediaResponse(finalUrl, contentTypeHeader) {
  const mime = (contentTypeHeader || '').split(';')[0].trim().toLowerCase();
  if (mime.includes('mpegurl') || mime.includes('dash+xml')) {
    return false;
  }
  try {
    if (new URL(finalUrl).pathname.replace(/\/+$/, '').toLowerCase().endsWith('.mpd')) {
      return false;
    }
  } catch {
    // Ignore URL parse errors
  }
  if (mime.startsWith('video/') || mime.startsWith('audio/')) {
    return true;
  }
  if (mime === 'application/octet-stream' || mime === 'binary/octet-stream') {
    try {
      const pathname = new URL(finalUrl).pathname.replace(/\/+$/, '').toLowerCase();
      for (const ext of MEDIA_OCTET_EXTENSIONS) {
        if (pathname.endsWith(ext)) {
          return true;
        }
      }
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Parse a non-negative integer Content-Length header, or return null if unavailable.
 */
function parseContentLength(headers) {
  const raw = headers.get('content-length');
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) ? num : null;
}

/**
 * Read a response body as text up to maxBytes, returning 413 if exceeded.
 */
async function readTextWithLimit(response, maxBytes) {
  const declaredLength = parseContentLength(response.headers);
  if (declaredLength !== null && declaredLength > maxBytes) {
    await cancelBodySafely(response);
    return {
      ok: false,
      status: 413,
      error: `Upstream response exceeds maximum size of ${maxBytes} bytes`,
    };
  }

  if (!response.body) {
    return { ok: true, text: '' };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength > 0) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          return {
            ok: false,
            status: 413,
            error: `Upstream response exceeds maximum size of ${maxBytes} bytes`,
          };
        }
        chunks.push(value);
      }
    }
  } catch (err) {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
    throw err;
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const contentType = response.headers.get('content-type') || '';
  const charsetMatch = contentType.match(/charset\s*=\s*["']?([^;\s"']+)/i);
  let text;
  if (charsetMatch) {
    try {
      text = new TextDecoder(charsetMatch[1], { fatal: false }).decode(combined);
    } catch {
      text = new TextDecoder('utf-8', { fatal: false }).decode(combined);
    }
  } else {
    text = new TextDecoder('utf-8', { fatal: false }).decode(combined);
  }

  return { ok: true, text };
}

/**
 * Parse total byte length for /api/probe from Content-Range (206) or Content-Length (200).
 */
function parseProbeContentLength(response) {
  const contentRange = response.headers.get('content-range');
  if (contentRange) {
    const match = contentRange.match(/\/\s*(\d+)\s*$/);
    if (match) {
      const total = Number(match[1]);
      if (Number.isSafeInteger(total)) {
        return total;
      }
    }
  }
  if (response.status !== 206) {
    return parseContentLength(response.headers);
  }
  return null;
}

/**
 * Strip disallowed characters from a Content-Disposition UTF-8 filename candidate.
 */
function sanitizeFilename(rawName) {
  if (typeof rawName !== 'string') return '';
  let cleaned = rawName.replace(/[\/\\";\x00-\x1f\x7f-\x9f]/g, '').trim();
  if (!cleaned || /^\.+$/.test(cleaned)) {
    return '';
  }
  if (cleaned.startsWith('.')) {
    if (/^\.[A-Za-z0-9]{1,16}$/.test(cleaned)) {
      return `video${cleaned}`;
    }
    cleaned = cleaned.replace(/^\.+/, '').trim();
    if (!cleaned || /^\.+$/.test(cleaned)) {
      return '';
    }
  }
  return cleaned;
}

/**
 * Check whether a filename consists solely of safe printable ASCII characters (0x20-0x7E)
 * excluding path separators, quotes, and semicolons.
 */
function isSafeAsciiFilename(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    /^[\x20-\x7e]+$/.test(name) &&
    !/[\/\\";]/.test(name) &&
    !name.startsWith('.') &&
    !/^\.+$/.test(name)
  );
}

/**
 * Build a strictly printable ASCII (0x20-0x7E) fallback filename, preserving a clean ASCII extension if present.
 */
function toAsciiFallbackFilename(utf8Name) {
  if (isSafeAsciiFilename(utf8Name)) {
    return utf8Name;
  }

  const lastDot = utf8Name.lastIndexOf('.');
  let rawStem = utf8Name;
  let cleanExt = '';

  if (lastDot !== -1) {
    const candidateExt = utf8Name.slice(lastDot + 1);
    if (/^[A-Za-z0-9]{1,16}$/.test(candidateExt)) {
      rawStem = utf8Name.slice(0, lastDot);
      cleanExt = `.${candidateExt}`;
    }
  }

  const asciiStem = rawStem
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]+/g, '_')
    .replace(/[\/\\";]/g, '')
    .replace(/[_\s]+/g, (match) => (match.includes(' ') ? ' ' : '_'))
    .replace(/^[\s._-]+|[\s._-]+$/g, '');

  const fallback = asciiStem
    ? `${asciiStem}${cleanExt}`
    : cleanExt
      ? `video${cleanExt}`
      : 'video.mp4';
  return isSafeAsciiFilename(fallback) ? fallback : 'video.mp4';
}

/**
 * Encode a UTF-8 string per RFC 5987 (attr-char + percent-encoding).
 */
function encodeRfc5987Value(value) {
  const safe = typeof value.toWellFormed === 'function' ? value.toWellFormed() : value;
  return encodeURIComponent(safe).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * Build a ByteString-safe Content-Disposition header with an ASCII filename="..." fallback
 * and RFC 5987 filename*=UTF-8''... whenever the sanitized UTF-8 name differs.
 */
function buildContentDisposition(rawUtf8Name) {
  const utf8Name = sanitizeFilename(rawUtf8Name) || 'video.mp4';
  const asciiName = toAsciiFallbackFilename(utf8Name);
  if (asciiName === utf8Name) {
    return `attachment; filename="${asciiName}"`;
  }
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeRfc5987Value(utf8Name)}`;
}

/**
 * Derive a fallback filename from the final/target URL path.
 */
function deriveFilenameFromUrl(urlString) {
  try {
    const pathname = new URL(urlString).pathname;
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length === 0) return '';
    let last = segments[segments.length - 1];
    try {
      last = decodeURIComponent(last);
    } catch {
      // Keep raw segment if percent-encoding is malformed
    }
    return sanitizeFilename(last);
  } catch {
    return '';
  }
}

/**
 * Build clean browser-like headers for upstream fetches.
 */
function buildUpstreamHeaders({ accept, referer, range, targetUrl } = {}) {
  const headers = {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: accept || '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (referer) {
    headers['Referer'] = referer;
    const refOrigin = normalizeOrigin(referer);
    const targetOrigin = targetUrl ? normalizeOrigin(targetUrl) : '';
    if (refOrigin && targetOrigin && refOrigin !== targetOrigin) {
      headers['Origin'] = refOrigin;
    }
  }
  if (range) {
    headers['Range'] = range;
  }
  return headers;
}

/**
 * Handle GET /api/fetch?url=<encodedUrl>&referer=<optional>
 */
async function handleFetchEndpoint(searchParams, env, isHead) {
  const validated = validateUrlAndReferer(searchParams, env);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.status, env, {}, isHead);
  }

  const result = await fetchWithValidatedRedirects(
    validated.url,
    {
      method: 'GET',
      headers: buildUpstreamHeaders({
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,video/*;q=0.8,*/*;q=0.7',
        referer: validated.referer,
        targetUrl: validated.url,
      }),
    },
    env
  );

  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status, env, {}, isHead);
  }

  const { response, finalUrl, controller, timer } = result;

  try {
    if (!response.ok) {
      await cancelBodySafely(response);
      const outStatus = response.status === 404 ? 404 : 502;
      return jsonResponse(
        {
          error: `Upstream server responded with HTTP ${response.status}`,
          upstreamStatus: response.status,
        },
        outStatus,
        env,
        {},
        isHead
      );
    }

    const contentType = (response.headers.get('content-type') || '').trim();
    if (isMediaResponse(finalUrl, contentType)) {
      const contentLength = parseContentLength(response.headers);
      await cancelBodySafely(response);
      return jsonResponse(
        {
          kind: 'media',
          finalUrl,
          status: response.status,
          contentType,
          contentLength,
        },
        200,
        env,
        {},
        isHead
      );
    }

    if (isHead) {
      await cancelBodySafely(response);
      return jsonResponse(
        {
          kind: 'text',
          finalUrl,
          status: response.status,
          contentType,
          body: '',
        },
        200,
        env,
        {},
        true
      );
    }

    const bodyRead = await readTextWithLimit(response, MAX_TEXT_BYTES);
    if (!bodyRead.ok) {
      return jsonResponse({ error: bodyRead.error }, bodyRead.status, env, {}, false);
    }

    return jsonResponse(
      {
        kind: 'text',
        finalUrl,
        status: response.status,
        contentType,
        body: bodyRead.text,
      },
      200,
      env,
      {},
      false
    );
  } catch (err) {
    await cancelBodySafely(response);
    const timedOut = err?.name === 'AbortError' || controller.signal.aborted;
    return jsonResponse(
      {
        error: timedOut
          ? 'Upstream body read timed out'
          : `Failed to read upstream body: ${err?.message || 'unknown error'}`,
      },
      timedOut ? 504 : 502,
      env,
      {},
      isHead
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Validate `url` and optional `referer` query parameters shared by probe/stream/download.
 */
function validateUrlAndReferer(searchParams, env) {
  const urlValidation = validateTargetUrl(searchParams.get('url'), env, 'url');
  if (!urlValidation.ok) {
    return urlValidation;
  }

  const rawReferer = (searchParams.get('referer') || '').trim();
  let referer = '';
  if (rawReferer !== '') {
    const refValidation = validateTargetUrl(rawReferer, env, 'referer');
    if (!refValidation.ok) {
      return refValidation;
    }
    referer = refValidation.url;
  }

  return { ok: true, url: urlValidation.url, referer };
}

/**
 * Handle GET /api/probe?url=<encodedUrl>&referer=<optional>
 */
async function handleProbeEndpoint(searchParams, env, isHead) {
  const validated = validateUrlAndReferer(searchParams, env);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.status, env, {}, isHead);
  }

  const baseHeaders = buildUpstreamHeaders({
    accept: '*/*',
    referer: validated.referer,
    targetUrl: validated.url,
  });

  let result = await fetchWithValidatedRedirects(
    validated.url,
    { method: 'HEAD', headers: baseHeaders },
    env
  );

  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status, env, {}, isHead);
  }

  clearTimeout(result.timer);
  await cancelBodySafely(result.response);

  if (result.response.status === 405 || result.response.status === 501 || result.response.status === 403) {
    result = await fetchWithValidatedRedirects(
      result.finalUrl,
      {
        method: 'GET',
        headers: buildUpstreamHeaders({
          accept: '*/*',
          referer: validated.referer,
          range: 'bytes=0-0',
          targetUrl: result.finalUrl,
        }),
      },
      env
    );

    if (!result.ok) {
      return jsonResponse({ error: result.error }, result.status, env, {}, isHead);
    }

    clearTimeout(result.timer);
    await cancelBodySafely(result.response);
  }

  const { response, finalUrl } = result;
  if (!response.ok) {
    const outStatus = response.status === 404 ? 404 : 502;
    return jsonResponse(
      {
        error: `Upstream server responded with HTTP ${response.status}`,
        upstreamStatus: response.status,
      },
      outStatus,
      env,
      {},
      isHead
    );
  }

  const contentType = (response.headers.get('content-type') || '').trim();
  const contentLength = parseProbeContentLength(response);
  const rawAcceptRanges = response.headers.get('accept-ranges');
  const acceptRanges = rawAcceptRanges
    ? rawAcceptRanges.trim().toLowerCase()
    : response.status === 206
      ? 'bytes'
      : null;

  return jsonResponse(
    {
      ok: true,
      finalUrl,
      contentType,
      contentLength,
      acceptRanges,
    },
    200,
    env,
    {},
    isHead
  );
}

/**
 * Handle GET /api/stream?url=<encodedUrl>&referer=<optional>
 */
async function handleStreamEndpoint(request, searchParams, env, isHead) {
  const validated = validateUrlAndReferer(searchParams, env);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.status, env, {}, isHead);
  }

  const incomingRange = request.headers.get('range');
  const result = await fetchWithValidatedRedirects(
    validated.url,
    {
      method: 'GET',
      headers: buildUpstreamHeaders({
        accept: '*/*',
        referer: validated.referer,
        range: incomingRange || undefined,
        targetUrl: validated.url,
      }),
    },
    env
  );

  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status, env, {}, isHead);
  }

  const { response, timer } = result;
  // Clear connection-establishment timer before streaming potentially large media
  clearTimeout(timer);

  if (!response.ok) {
    await cancelBodySafely(response);
    if (response.status === 416) {
      const extra = {};
      const cr = response.headers.get('content-range');
      if (cr) extra['Content-Range'] = cr;
      return jsonResponse(
        { error: 'Requested range not satisfiable', upstreamStatus: 416 },
        416,
        env,
        extra,
        isHead
      );
    }
    const outStatus = response.status === 404 ? 404 : 502;
    return jsonResponse(
      {
        error: `Upstream server responded with HTTP ${response.status}`,
        upstreamStatus: response.status,
      },
      outStatus,
      env,
      {},
      isHead
    );
  }

  try {
    const headers = new Headers(buildCorsHeaders(env));
    headers.set('Content-Type', response.headers.get('content-type') || 'application/octet-stream');

    for (const headerName of ['Content-Length', 'Content-Range', 'Accept-Ranges']) {
      const val = response.headers.get(headerName);
      if (val !== null) {
        headers.set(headerName, val);
      }
    }

    if (isHead) {
      await cancelBodySafely(response);
      return new Response(null, { status: response.status, headers });
    }

    return new Response(response.body, {
      status: response.status,
      headers,
    });
  } catch (err) {
    await cancelBodySafely(response);
    throw err;
  }
}

/**
 * Handle GET /api/download?url=<encodedUrl>&filename=<optional>&referer=<optional>
 */
async function handleDownloadEndpoint(searchParams, env, isHead) {
  const validated = validateUrlAndReferer(searchParams, env);
  if (!validated.ok) {
    return jsonResponse({ error: validated.error }, validated.status, env, {}, isHead);
  }

  const result = await fetchWithValidatedRedirects(
    validated.url,
    {
      method: 'GET',
      headers: buildUpstreamHeaders({
        accept: '*/*',
        referer: validated.referer,
        targetUrl: validated.url,
      }),
    },
    env
  );

  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status, env, {}, isHead);
  }

  const { response, finalUrl, timer } = result;
  clearTimeout(timer);

  if (!response.ok) {
    await cancelBodySafely(response);
    const outStatus = response.status === 404 ? 404 : 502;
    return jsonResponse(
      {
        error: `Upstream server responded with HTTP ${response.status}`,
        upstreamStatus: response.status,
      },
      outStatus,
      env,
      {},
      isHead
    );
  }

  try {
    const rawFilename = searchParams.get('filename') || '';
    const filename =
      sanitizeFilename(rawFilename) ||
      deriveFilenameFromUrl(finalUrl) ||
      deriveFilenameFromUrl(validated.url) ||
      'video.mp4';

    const headers = new Headers(buildCorsHeaders(env));
    headers.set('Content-Type', response.headers.get('content-type') || 'application/octet-stream');
    const contentLength = response.headers.get('content-length');
    if (contentLength !== null) {
      headers.set('Content-Length', contentLength);
    }
    headers.set('Content-Disposition', buildContentDisposition(filename));

    if (isHead) {
      await cancelBodySafely(response);
      return new Response(null, { status: response.status, headers });
    }

    return new Response(response.body, {
      status: response.status,
      headers,
    });
  } catch (err) {
    await cancelBodySafely(response);
    throw err;
  }
}

export default {
  async fetch(request, env, ctx) {
    void ctx;
    const allowed = parseAllowedOrigins(env);
    const requestOrigin = normalizeOrigin(request.headers.get('origin'));

    try {
      if (request.method === 'OPTIONS') {
        if (allowed && (!requestOrigin || !allowed.set.has(requestOrigin))) {
          return jsonResponse({ error: 'Origin not allowed' }, 403, env, {}, false, requestOrigin);
        }
        const headers = new Headers(buildCorsHeaders(env, requestOrigin));
        headers.set('Access-Control-Max-Age', '86400');
        return new Response(null, { status: 204, headers });
      }

      const isHead = request.method === 'HEAD';
      if (request.method !== 'GET' && !isHead) {
        return jsonResponse(
          { error: `Method ${request.method} not allowed` },
          405,
          env,
          { Allow: 'GET, HEAD, OPTIONS' },
          false,
          requestOrigin
        );
      }

      const reqUrl = new URL(request.url);
      const { pathname, searchParams } = reqUrl;

      if (pathname === '/health') {
        return jsonResponse(
          { ok: true, service: SERVICE_NAME, version: SERVICE_VERSION },
          200,
          env,
          {},
          isHead,
          requestOrigin
        );
      }

      if (pathname.startsWith('/api/')) {
        const originCheck = checkAllowedRequestOrigin(request, env);
        if (!originCheck.ok) {
          return jsonResponse({ error: originCheck.error }, 403, env, {}, isHead, requestOrigin);
        }
      }

      let res = null;
      if (pathname === '/api/fetch') {
        res = await handleFetchEndpoint(searchParams, env, isHead);
      } else if (pathname === '/api/probe') {
        res = await handleProbeEndpoint(searchParams, env, isHead);
      } else if (pathname === '/api/stream') {
        res = await handleStreamEndpoint(request, searchParams, env, isHead);
      } else if (pathname === '/api/download') {
        res = await handleDownloadEndpoint(searchParams, env, isHead);
      } else {
        return jsonResponse(
          { error: `Route not found: ${pathname}` },
          404,
          env,
          {},
          isHead,
          requestOrigin
        );
      }

      if (res && allowed && requestOrigin && allowed.set.has(requestOrigin)) {
        res.headers.set('Access-Control-Allow-Origin', requestOrigin);
      }
      return res;
    } catch {
      return jsonResponse({ error: 'Internal worker error' }, 500, env, {}, false, requestOrigin);
    }
  },
};
