import { describe, expect, test, vi } from 'vitest';
import { createHttpContext } from './http.js';
import { RateLimitError } from './types.js';

const url = 'https://jobs.example.com/search';

// A plain object: `new Response` refuses status 999.
const respond = (status: number, headers: Record<string, string> = {}) =>
  vi.fn<typeof fetch>(
    async () =>
      ({
        ok: status >= 200 && status < 300,
        status,
        headers: new Headers(headers),
        body: null,
        text: async () => 'body',
      }) as Response,
  );

const fetchText = (fetch: typeof globalThis.fetch) =>
  createHttpContext({ sourceId: 'fake', fetch }).fetchText(url);

describe('createHttpContext', () => {
  test('returns the text of a 200, sending the headers and a signal', async () => {
    const fetch = respond(200);
    await expect(fetchText(fetch)).resolves.toBe('body');
    expect(fetch).toHaveBeenCalledWith(url, {
      headers: {
        'User-Agent': 'hearthway-connector',
        'Accept-Language': 'en',
      },
      signal: expect.any(AbortSignal),
    });
  });

  test('sends the given user agent', async () => {
    const fetch = respond(200);
    await createHttpContext({
      sourceId: 'fake',
      userAgent: 'Browser/1.0',
      fetch,
    }).fetchText(url);
    expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({
      'User-Agent': 'Browser/1.0',
    });
  });

  test.each<[number, Record<string, string>, number | undefined]>([
    [429, { 'Retry-After': '120' }, 120],
    [429, {}, undefined],
    [429, { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' }, undefined],
    [999, {}, undefined],
    [403, {}, undefined],
  ])('%i with %o is a RateLimitError', async (status, headers, retryAfter) => {
    const error = await fetchText(respond(status, headers)).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RateLimitError);
    expect(error).toMatchObject({ sourceId: 'fake', status, retryAfter });
  });

  test('a 500 is a plain error naming the status', async () => {
    const error = await fetchText(respond(500)).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(RateLimitError);
    expect(error).toMatchObject({ message: `HTTP 500 from ${url}` });
  });

  test('a timeout surfaces as the fetch error', async () => {
    const context = createHttpContext({
      sourceId: 'fake',
      timeoutMs: 1,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason),
          );
        }),
    });
    await expect(context.fetchText(url)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
  });
});
