/**
 * Resilient fetch utility with automatic AbortController timeout and
 * safe exponential-backoff retries on transient network / 502-504 errors.
 */

const TRANSIENT_STATUSES = new Set([408, 429, 502, 503, 504]);

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

export async function resilientFetch(url, options = {}) {
  const {
    timeoutMs = 12000,
    retries = 1,
    retryDelayMs = 450,
    signal: externalSignal,
    ...fetchOptions
  } = options;

  const method = String(fetchOptions.method || 'GET').toUpperCase();
  const maxAttempts = (method === 'GET' || method === 'HEAD') ? Math.max(1, retries + 1) : 1;

  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        clearTimeout(timer);
        throw new DOMException('Aborted', 'AbortError');
      }
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const response = await fetch(url, { ...fetchOptions, signal: controller.signal });
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);

      if (!TRANSIENT_STATUSES.has(response.status) || attempt === maxAttempts) {
        return response;
      }
      lastError = new Error(`HTTP ${response.status}`);
    } catch (err) {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
      if (externalSignal?.aborted) throw err;
      lastError = err;
      if (attempt === maxAttempts) throw err;
    }

    await delay(retryDelayMs * attempt, externalSignal);
  }

  throw lastError || new Error('Request failed');
}

export async function resilientFetchJson(url, options = {}) {
  const res = await resilientFetch(url, options);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON (${res.status})`);
  }
}
