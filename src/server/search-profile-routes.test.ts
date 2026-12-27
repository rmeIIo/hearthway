import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { listSearchProfiles } from '../search-profiles/store.js';
import { createServer } from './index.js';

let root: string;
let db: DatabaseSync;
let server: ReturnType<typeof createServer>;
let url: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'hw-routes-'));
  db = openDatabase(root);
  runMigrations(db, root, undefined, () => {});
  server = createServer({ db });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  url = `http://127.0.0.1:${port}/api/search-profiles`;
});

afterEach(async () => {
  server.close();
  await once(server, 'close');
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const call = async (
  method: string,
  path = '',
  body?: unknown,
  type = 'application/json',
) => {
  const res = await fetch(url + path, {
    method,
    headers: { 'content-type': type },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

const rejected = (field: string) => ({
  error: 'validation',
  fields: [{ field, message: expect.stringContaining(field) }],
});

test('creates, disables and lists profiles', async () => {
  const created = await call('POST', '', { keyword: 'backend' });
  expect(created.status).toBe(201);
  expect(created.body).toMatchObject({
    id: 1,
    remote: false,
    enabled: true,
  });

  const patched = await call('PATCH', '/1', { enabled: false });
  expect(patched.status).toBe(200);

  const listed = await call('GET');
  expect(listed.status).toBe(200);
  expect(listed.body).toEqual([{ ...created.body, enabled: false }]);
});

test('returns 404 for an unknown id', async () => {
  expect((await call('PATCH', '/99', { enabled: false })).status).toBe(404);
});

test.each([
  ['POST', '', { keyword: '' }, 400, 'keyword'],
  ['POST', '', '{nope', 400, 'body'],
  ['POST', '', { keyword: 'a'.repeat(17 * 1024) }, 413, 'body'],
  ['PATCH', '/1', {}, 400, 'body'],
  ['PATCH', '/1', '{nope', 400, 'body'],
  ['PATCH', '/1', { keyword: ' ' }, 400, 'keyword'],
])(
  'rejects %s%s (case %#) without writing',
  async (method, path, body, status, field) => {
    await call('POST', '', { keyword: 'backend' });
    const before = listSearchProfiles(db);

    expect(await call(method, path, body)).toEqual({
      status,
      body: rejected(field),
    });
    expect(listSearchProfiles(db)).toEqual(before);
  },
);

test.each([
  ['POST', ''],
  ['PATCH', '/1'],
])('refuses a text/plain %s%s without writing', async (method, path) => {
  await call('POST', '', { keyword: 'backend' });
  const before = listSearchProfiles(db);

  const body = { keyword: 'csrf' };
  expect(await call(method, path, body, 'text/plain')).toEqual({
    status: 415,
    body: { error: 'unsupported_media_type' },
  });
  expect(listSearchProfiles(db)).toEqual(before);
});

test('a foreign Host is refused (DNS rebinding)', async () => {
  // fetch does not let the Host header be set.
  const req = request(url, { headers: { host: 'attacker.example' } }).end();
  const [res] = await once(req, 'response');
  res.resume();

  expect(res.statusCode).toBe(403);
});
