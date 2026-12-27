import { afterEach, expect, test, vi } from 'vitest';
import { ApiError, apiFetch } from './client';

afterEach(() => vi.unstubAllGlobals());

function stub(response: Response) {
  const fetch = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

test('prefixes /api and returns the JSON body', async () => {
  const fetch = stub(Response.json({ id: 1 }));

  expect(await apiFetch('/jobs')).toEqual({ id: 1 });

  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe('/api/jobs');
  expect(init.headers.get('accept')).toBe('application/json');
  expect(init.headers.has('content-type')).toBe(false);
});

test('sets Content-Type only when there is a body', async () => {
  const fetch = stub(Response.json({}));

  await apiFetch('/jobs', { method: 'POST', body: '{}' });

  const [, init] = fetch.mock.calls[0]!;
  expect(init.headers.get('content-type')).toBe('application/json');
});

test('throws ApiError with the status on non-2xx', async () => {
  stub(new Response('nope', { status: 404, statusText: 'Not Found' }));

  const error = await apiFetch('/jobs').catch((e: unknown) => e);

  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 404, message: 'Not Found' });
  expect((error as ApiError).body).toBeUndefined();
});

test('keeps the JSON body of an error response', async () => {
  const body = { error: 'validation', fields: [] };
  stub(Response.json(body, { status: 400 }));

  const error = await apiFetch('/jobs').catch((e: unknown) => e);

  expect(error).toMatchObject({ status: 400, body });
});

test('returns undefined for 204', async () => {
  stub(new Response(null, { status: 204 }));

  expect(await apiFetch('/jobs/1')).toBeUndefined();
});
