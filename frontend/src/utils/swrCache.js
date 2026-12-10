/**
 * Lightweight Stale-While-Revalidate (SWR) cache for instant 0ms UI rendering
 * backed by in-memory Map + sessionStorage with background revalidation.
 */

import { resilientFetchJson } from './resilientFetch';

const memoryCache = new Map();
const STORAGE_PREFIX = 'wp_swr_v1:';

export function getSwrCache(key, maxAgeMs = 5 * 60 * 1000) {
  const now = Date.now();
  const mem = memoryCache.get(key);
  if (mem && now - mem.ts <= maxAgeMs) {
    return mem.data;
  }
  try {
    const raw = sessionStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.ts === 'number' && now - parsed.ts <= maxAgeMs) {
      memoryCache.set(key, parsed);
      return parsed.data;
    }
  } catch {
    // Ignore storage quota or parse errors.
  }
  return null;
}

export function setSwrCache(key, data) {
  const entry = { ts: Date.now(), data };
  memoryCache.set(key, entry);
  try {
    sessionStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Session storage may be full or unavailable.
  }
}

export function invalidateSwrCache(key) {
  memoryCache.delete(key);
  try {
    sessionStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    // Ignore.
  }
}

export async function swrFetchJson(key, url, { onUpdate, maxAgeMs = 5 * 60 * 1000, fetchOptions = {} } = {}) {
  const cached = getSwrCache(key, maxAgeMs);
  const revalidate = resilientFetchJson(url, { credentials: 'same-origin', ...fetchOptions })
    .then((fresh) => {
      setSwrCache(key, fresh);
      if (typeof onUpdate === 'function') onUpdate(fresh);
      return fresh;
    });

  if (cached !== null) {
    revalidate.catch(() => {});
    return cached;
  }
  return revalidate;
}
