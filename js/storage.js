/**
 * Pull-Tab browser localStorage persistence helpers.
 * Pure ES module with zero dependencies.
 */

const KEYS = {
  workerUrl: 'pulltab:workerUrl',
  theme: 'pulltab:theme',
  history: 'pulltab:history',
  bookmarkletFallback: 'pulltab:bookmarkletFallback',
};

const VALID_THEMES = new Set(['system', 'light', 'dark']);
const VALID_BOOKMARKLET_MODES = new Set(['auto', 'bar']);
const MAX_HISTORY_ITEMS = 50;

function getStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function safeGetItem(key) {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key, value) {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function safeRemoveItem(key) {
  const storage = getStorage();
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

function normalizeStoredWorkerUrl(url) {
  if (typeof url !== 'string') return '';
  return url.trim().replace(/\/+$/, '');
}

export function getStoredWorkerPreference() {
  const raw = safeGetItem(KEYS.workerUrl);
  if (raw === null) return null;
  return normalizeStoredWorkerUrl(raw);
}

export function getWorkerUrl() {
  const raw = safeGetItem(KEYS.workerUrl);
  return normalizeStoredWorkerUrl(raw || '');
}

export function setWorkerUrl(url) {
  const normalized = normalizeStoredWorkerUrl(url);
  if (!normalized) {
    safeSetItem(KEYS.workerUrl, '');
    return '';
  }
  safeSetItem(KEYS.workerUrl, normalized);
  return normalized;
}

export function getTheme() {
  const raw = safeGetItem(KEYS.theme);
  if (raw && VALID_THEMES.has(raw)) {
    return raw;
  }
  return 'system';
}

export function setTheme(theme) {
  const normalized = typeof theme === 'string' && VALID_THEMES.has(theme)
    ? theme
    : 'system';
  safeSetItem(KEYS.theme, normalized);
  return normalized;
}

export function getBookmarkletFallbackMode() {
  const raw = safeGetItem(KEYS.bookmarkletFallback);
  return raw === 'bar' ? 'bar' : 'auto';
}

export function setBookmarkletFallbackMode(mode) {
  const normalized = typeof mode === 'string' && VALID_BOOKMARKLET_MODES.has(mode)
    ? mode
    : 'auto';
  safeSetItem(KEYS.bookmarkletFallback, normalized);
  return normalized;
}

function sanitizeHistoryEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.url !== 'string' || !entry.url.trim()) return null;

  const url = entry.url.trim();
  const id = typeof entry.id === 'string' && entry.id.trim()
    ? entry.id.trim()
    : createHistoryId();

  return {
    id,
    url,
    title: typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : url,
    videoCount: Number.isFinite(Number(entry.videoCount)) ? Math.max(0, Number(entry.videoCount)) : 0,
    mode: typeof entry.mode === 'string' && entry.mode.trim() ? entry.mode.trim() : 'direct',
    timestamp: Number.isFinite(Number(entry.timestamp)) ? Number(entry.timestamp) : Date.now(),
  };
}

function createHistoryId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  return `hist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function getHistory() {
  const raw = safeGetItem(KEYS.history);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items = [];
    const seenUrls = new Set();
    for (const item of parsed) {
      const clean = sanitizeHistoryEntry(item);
      if (!clean || seenUrls.has(clean.url)) continue;
      seenUrls.add(clean.url);
      items.push(clean);
      if (items.length >= MAX_HISTORY_ITEMS) break;
    }
    return items;
  } catch {
    return [];
  }
}

function saveHistory(items) {
  const trimmed = items.slice(0, MAX_HISTORY_ITEMS);
  safeSetItem(KEYS.history, JSON.stringify(trimmed));
  return trimmed;
}

export function addHistoryEntry({ url, title = '', videoCount = 0, mode = 'direct' } = {}) {
  if (typeof url !== 'string' || !url.trim()) {
    return getHistory();
  }

  let normalizedUrl = url.trim();
  try {
    normalizedUrl = new URL(normalizedUrl).href;
  } catch {
    // Keep trimmed string if not parseable as full URL
  }

  const existing = getHistory().filter((item) => item.url !== normalizedUrl);
  const nextEntry = {
    id: createHistoryId(),
    url: normalizedUrl,
    title: typeof title === 'string' && title.trim() ? title.trim() : normalizedUrl,
    videoCount: Number.isFinite(Number(videoCount)) ? Math.max(0, Number(videoCount)) : 0,
    mode: typeof mode === 'string' && mode.trim() ? mode.trim() : 'direct',
    timestamp: Date.now(),
  };

  return saveHistory([nextEntry, ...existing]);
}

export function removeHistoryEntry(id) {
  if (!id) return getHistory();
  const filtered = getHistory().filter((item) => item.id !== id);
  return saveHistory(filtered);
}

export function clearHistory() {
  safeRemoveItem(KEYS.history);
  return [];
}
