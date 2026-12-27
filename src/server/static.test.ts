import { once } from 'node:events';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serveStatic } from './static.js';

const dir = mkdtempSync(join(tmpdir(), 'hw-static-'));
const root = join(dir, 'web');
const serve = serveStatic(root);
const server = http.createServer(async (req, res) => {
  if (!(await serve(req, res))) res.writeHead(404).end();
});
let port: number;

beforeAll(async () => {
  writeFileSync(join(dir, 'secret.txt'), 'TOP SECRET');
  mkdirSync(root);
  writeFileSync(join(root, 'index.html'), '<h1>Hearthway</h1>');
  writeFileSync(join(root, 'app.js'), 'console.log(1)');
  symlinkSync(join(dir, 'secret.txt'), join(root, 'link.txt'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.close();
  await once(server, 'close');
  rmSync(dir, { recursive: true, force: true });
});

// Sends the path as given: fetch would normalise "..", so use http.request.
function get(path: string, method = 'GET', accept = '*/*') {
  return new Promise<{ status: number; type?: string; body: string }>(
    (resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, path, method, headers: { accept } },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (body += chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              type: res.headers['content-type'],
              body,
            }),
          );
        },
      );
      req.on('error', reject);
      req.end();
    },
  );
}

test('/ returns index.html as HTML', async () => {
  const res = await get('/');
  expect(res.status).toBe(200);
  expect(res.type).toBe('text/html; charset=utf-8');
  expect(res.body).toContain('Hearthway');
});

test('serves a script with a JavaScript content type', async () => {
  const res = await get('/app.js');
  expect(res.status).toBe(200);
  expect(res.type).toMatch(/^text\/javascript/);
});

test('missing file returns 404', async () => {
  expect((await get('/missing.js')).status).toBe(404);
});

test('non-GET returns 404', async () => {
  expect((await get('/', 'POST')).status).toBe(404);
});

test.each([
  '/../secret.txt',
  '/%2e%2e/secret.txt',
  '/%2e%2e%2fsecret.txt',
  '/%E0%A4%A',
  '/link.txt',
])('%s never serves the file outside the root', async (path) => {
  const res = await get(path);
  expect(res.status).toBe(404);
  expect(res.body).not.toContain('TOP SECRET');
});

test('a page navigation to an app route gets index.html', async () => {
  const res = await get('/funnel', 'GET', 'text/html,*/*');
  expect(res.status).toBe(200);
  expect(res.body).toContain('Hearthway');
});

test.each(['/api/nope', '/missing.js'])(
  '%s stays 404 even when HTML is accepted',
  async (path) => {
    expect((await get(path, 'GET', 'text/html')).status).toBe(404);
  },
);
