import {
  BLOCK_STATUSES,
  RateLimitError,
  type ConnectorContext,
} from './types.js';

export function createHttpContext({
  sourceId,
  userAgent = 'hearthway-connector',
  fetch = globalThis.fetch,
  timeoutMs = 15000,
}: {
  sourceId: string;
  userAgent?: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
}): ConnectorContext {
  return {
    async fetchText(url) {
      const res = await fetch(url, {
        headers: {
          'User-Agent': userAgent,
          'Accept-Language': 'en',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return res.text();
      // An unread body keeps the connection open.
      await res.body?.cancel();
      if (BLOCK_STATUSES.includes(res.status)) {
        // Only the seconds form; an HTTP date is ignored.
        const retryAfter = res.headers.get('retry-after');
        throw new RateLimitError(
          sourceId,
          res.status,
          retryAfter && /^\d+$/.test(retryAfter)
            ? Number(retryAfter)
            : undefined,
        );
      }
      throw new Error(`HTTP ${res.status} from ${url}`);
    },
  };
}
