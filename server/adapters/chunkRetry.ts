import { FriendlyError } from './types.js';

export const DEFAULT_CHUNK_RETRY_MAX = 3;
export const DEFAULT_CHUNK_RETRY_BASE_MS = 1000;

let testRetryBaseDelayMsOverride: number | null = null;

export function setChunkRetryBaseDelayMsForTest(ms: number | null): void {
  testRetryBaseDelayMsOverride = ms;
}

export function getChunkUploadTimeoutMs(chunkBytes: number): number {
  const safeBytes = Math.max(0, Number(chunkBytes || 0));
  // Baseline 60s; scale up for 16MB/32MB slices assuming >= 256 KB/s, capped at 180s
  const scaled = Math.ceil(safeBytes / (256 * 1024)) * 1000;
  return Math.min(180_000, Math.max(60_000, scaled));
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

export function isRetryableChunkError(err: unknown, externalSignal?: AbortSignal): boolean {
  if (externalSignal?.aborted) return false;
  if (!err) return false;
  if (err instanceof FriendlyError) {
    if (err.statusCode === 499) return false;
    return isRetryableHttpStatus(err.statusCode);
  }
  const anyErr = err as {
    name?: string;
    code?: string;
    message?: string;
    status?: number;
    statusCode?: number;
    cause?: { code?: string };
  };
  if (typeof anyErr.status === 'number') {
    return isRetryableHttpStatus(anyErr.status);
  }
  if (typeof anyErr.statusCode === 'number') {
    return isRetryableHttpStatus(anyErr.statusCode);
  }
  if (anyErr.name === 'AbortError' || anyErr.name === 'TimeoutError') {
    return true;
  }
  const code = String(anyErr.code || anyErr.cause?.code || '').toUpperCase();
  if (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNREFUSED' ||
    code === 'EPIPE' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code.startsWith('UND_ERR_')
  ) {
    return true;
  }
  const msg = String(anyErr.message || '').toLowerCase();
  if (
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('socket') ||
    msg.includes('econnreset')
  ) {
    return true;
  }
  return false;
}

export async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw new FriendlyError('操作已取消或暂停', 499);
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new FriendlyError('操作已取消或暂停', 499));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  abortMessage = '操作已取消或暂停',
  timeoutMessage = '分片上传请求超时'
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new FriendlyError(abortMessage, 499);
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err: any) {
    if (externalSignal?.aborted) {
      throw new FriendlyError(abortMessage, 499);
    }
    if (err?.name === 'AbortError') {
      throw new FriendlyError(timeoutMessage, 504);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function withChunkRetry<T>(
  task: (attempt: number) => Promise<T>,
  opts: {
    maxRetries?: number;
    baseDelayMs?: number;
    signal?: AbortSignal;
    onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
  } = {}
): Promise<T> {
  const maxRetries = opts.maxRetries ?? DEFAULT_CHUNK_RETRY_MAX;
  const baseDelayMs =
    opts.baseDelayMs ?? testRetryBaseDelayMsOverride ?? DEFAULT_CHUNK_RETRY_BASE_MS;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts.signal?.aborted) {
      throw new FriendlyError('操作已取消或暂停', 499);
    }
    try {
      return await task(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isRetryableChunkError(err, opts.signal)) {
        throw err;
      }
      const delayMs = baseDelayMs * Math.pow(2, attempt);
      opts.onRetry?.(attempt + 1, delayMs, err);
      await sleepWithAbort(delayMs, opts.signal);
    }
  }
  throw lastError;
}
