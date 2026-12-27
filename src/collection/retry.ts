import { setTimeout } from 'node:timers/promises';

/** Waits baseMs, then twice as long each time; rethrows the last error. */
export async function withRetry<T>(
  fn: () => Promise<T>,
  {
    attempts = 3,
    baseMs = 1000,
    sleep = (ms: number): Promise<unknown> => setTimeout(ms),
    retryable = (() => true) as (error: unknown) => boolean,
  } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= attempts || !retryable(error)) throw error;
      await sleep(baseMs * 2 ** (attempt - 1));
    }
  }
}
