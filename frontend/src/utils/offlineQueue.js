const QUEUE_KEY = 'wp_offline_sync_queue_v1';
let owner = '';
let activeFlush;
let listenerAttached = false;
let retryTimer;
const RETRY_DELAY = 30_000;

function readQueue() {
  try {
    const items = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    return Array.isArray(items) ? items.filter((item) => item?.owner) : [];
  } catch {
    return [];
  }
}

function notifyQueueChanged() {
  window.dispatchEvent(new CustomEvent('wp-offline-queue-changed', {
    detail: { count: getOfflineQueueCount() },
  }));
}

function writeQueue(items) {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  notifyQueueChanged();
}

export function getOfflineQueueCount() {
  return readQueue().filter((item) => item.owner === owner).length;
}

export function getPendingActions(userId) {
  return readQueue().filter((item) => item.owner === String(userId));
}

export function setOfflineQueueOwner(userId) {
  owner = String(userId ?? '');
  notifyQueueChanged();
  if (owner) flushOfflineQueue().catch(() => {});
  else clearTimeout(retryTimer);
}

export function enqueueOfflineAction({ userId, url, body, dedupeKey }) {
  if (!userId) throw new Error('A signed-in account is required');
  const actionOwner = String(userId);
  const queue = readQueue().filter((item) =>
    !dedupeKey || item.owner !== actionOwner || item.dedupeKey !== dedupeKey
  );
  queue.push({
    id: crypto.randomUUID(),
    owner: actionOwner,
    url,
    body: { ...body, account_id: actionOwner },
    dedupeKey,
  });
  writeQueue(queue);
  flushOfflineQueue().catch(() => {});
}

function scheduleRetry(delay) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => flushOfflineQueue().catch(() => {}), Math.max(RETRY_DELAY, delay || 0));
}

export async function flushOfflineQueue() {
  if (activeFlush) return activeFlush;
  if (!owner || navigator.onLine === false) return;
  const activeOwner = owner;
  clearTimeout(retryTimer);
  const sendPending = async () => {
    const attempted = new Set();
    while (owner === activeOwner && navigator.onLine !== false) {
      const item = getPendingActions(activeOwner).find((entry) => !attempted.has(entry.id));
      if (!item) break;
      attempted.add(item.id);
      try {
        const response = await fetch(item.url, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item.body),
        });
        if (response.status === 401) break;
        if (response.status === 429 || response.status >= 500) {
          const retryAfter = response.headers.get('Retry-After');
          const wait = retryAfter && /^\d+$/.test(retryAfter)
            ? Math.min(2_147_483_647, Number(retryAfter) * 1000)
            : Date.parse(retryAfter || '') - Date.now();
          scheduleRetry(wait);
          break;
        }
        const result = response.ok ? await response.json() : null;
        if (result?.ok === true) {
          writeQueue(readQueue().filter((entry) => entry.id !== item.id));
        }
      } catch {
        scheduleRetry();
        break;
      }
    }
  };
  activeFlush = navigator.locks
    ? navigator.locks.request(QUEUE_KEY, sendPending)
    : sendPending();
  try {
    await activeFlush;
  } finally {
    activeFlush = null;
    if (owner && owner !== activeOwner) flushOfflineQueue().catch(() => {});
  }
}

export function initOfflineQueueAutoFlush() {
  if (listenerAttached) return;
  listenerAttached = true;
  const flush = () => flushOfflineQueue().catch(() => {});
  window.addEventListener('online', flush);
  window.addEventListener('storage', (event) => {
    if (event.key === QUEUE_KEY || event.key === null) notifyQueueChanged();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') flush();
  });
}
