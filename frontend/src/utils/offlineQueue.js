/**
 * Persistent Offline Mutation Queue.
 * Stores failed/offline POST mutations (favorites, Bible state, song stage notes)
 * in localStorage and flushes them automatically when the device comes back online.
 */

const QUEUE_KEY = 'wp_offline_sync_queue_v1';
let isFlushing = false;
let listenerAttached = false;

function readQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(items) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items.slice(-50)));
    window.dispatchEvent(new CustomEvent('wp-offline-queue-changed', { detail: { count: items.length } }));
  } catch {
    // Ignore storage errors.
  }
}

export function getOfflineQueueCount() {
  return readQueue().length;
}

export function enqueueOfflineAction({ url, method = 'POST', body, headers = {}, dedupeKey = null }) {
  const queue = readQueue();
  const nextItem = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    url,
    method,
    body,
    headers,
    dedupeKey,
    createdAt: Date.now(),
  };

  const filtered = dedupeKey
    ? queue.filter((item) => item.dedupeKey !== dedupeKey)
    : queue;
  filtered.push(nextItem);
  writeQueue(filtered);
  initOfflineQueueAutoFlush();
  return filtered.length;
}

export async function flushOfflineQueue() {
  if (isFlushing || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return { flushed: 0, remaining: getOfflineQueueCount() };
  }
  const queue = readQueue();
  if (queue.length === 0) return { flushed: 0, remaining: 0 };

  isFlushing = true;
  let flushed = 0;
  const remaining = [];

  try {
    for (const item of queue) {
      try {
        const res = await fetch(item.url, {
          method: item.method || 'POST',
          headers: { 'Content-Type': 'application/json', ...(item.headers || {}) },
          credentials: 'same-origin',
          body: typeof item.body === 'string' ? item.body : JSON.stringify(item.body),
        });
        if (res.ok || (res.status >= 400 && res.status < 500)) {
          flushed += 1;
        } else {
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
      }
    }
    writeQueue(remaining);
  } finally {
    isFlushing = false;
  }

  return { flushed, remaining: remaining.length };
}

export function initOfflineQueueAutoFlush() {
  if (listenerAttached || typeof window === 'undefined') return;
  listenerAttached = true;
  window.addEventListener('online', () => {
    flushOfflineQueue().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine !== false) {
      flushOfflineQueue().catch(() => {});
    }
  });
}
