import { ProviderError, QuotaExceededError, TimeoutError } from "@/errors";

/** Sleep for a number of milliseconds; rejects early if the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Timeouts, dropped connections, 408, 429 and 5xx are worth another try. */
export function isRetryable(error: unknown): boolean {
  if (error instanceof TimeoutError) return true;
  if (error instanceof QuotaExceededError) return false;
  if (!(error instanceof ProviderError)) return false;
  const { status } = error;
  return (
    status === undefined || status === 408 || status === 429 || status >= 500
  );
}

export interface RetryOptions {
  maxAttempts?: number;
  delayMs?: number;
  maxDelayMs?: number;
  /** Give up instead of waiting when the server asks for longer than this. */
  maxRetryAfterMs?: number;
  signal?: AbortSignal;
  shouldRetry?: (error: unknown) => boolean;
  onRetry?: (error: unknown, attempt: number, waitMs: number) => void;
}

/**
 * Retry with exponential backoff. A server-supplied Retry-After takes
 * precedence over the computed delay when it is longer.
 */
export async function retry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const {
    maxAttempts = 6,
    delayMs = 1000,
    maxDelayMs = 60_000,
    maxRetryAfterMs = 120_000,
    signal,
    shouldRetry = isRetryable,
    onRetry,
  } = options;

  for (let attempt = 1; ; attempt++) {
    signal?.throwIfAborted();
    try {
      return await fn();
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (!shouldRetry(error)) throw error;

      if (
        error instanceof ProviderError &&
        (error.retryAfterMs ?? 0) > maxRetryAfterMs
      ) {
        throw new QuotaExceededError(
          `${error.provider} asked to wait ${Math.round(error.retryAfterMs! / 1000)}s, longer than the allowed ${Math.round(maxRetryAfterMs / 1000)}s`,
          error
        );
      }
      if (attempt >= maxAttempts) throw error;

      const retryAfter =
        error instanceof ProviderError ? (error.retryAfterMs ?? 0) : 0;
      const backoff = Math.min(delayMs * 2 ** (attempt - 1), maxDelayMs);
      const waitMs = Math.max(backoff, retryAfter);
      onRetry?.(error, attempt, waitMs);
      await sleep(waitMs, signal);
    }
  }
}

/**
 * Run an operation with a time limit. The operation receives a signal that
 * aborts on timeout or when the parent signal aborts.
 */
export async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  ms: number,
  message = "Operation timed out",
  parent?: AbortSignal
): Promise<T> {
  parent?.throwIfAborted();
  const controller = new AbortController();
  let cleanup = () => {};

  const interrupted = new Promise<never>((_, reject) => {
    const stop = (reason: unknown) => {
      reject(reason);
      controller.abort(reason);
    };
    const timer = setTimeout(() => stop(new TimeoutError(message)), ms);
    const onParentAbort = () => stop(parent?.reason);
    parent?.addEventListener("abort", onParentAbort, { once: true });
    cleanup = () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    };
  });

  try {
    return await Promise.race([fn(controller.signal), interrupted]);
  } finally {
    cleanup();
  }
}

/** Run `worker` over items in order with at most `limit` in flight. */
export async function forEachConcurrent<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const index = next++;
      await worker(items[index], index);
    }
  };
  const size = Math.min(Math.max(1, Math.floor(limit)), items.length);
  await Promise.all(Array.from({ length: size }, run));
}
