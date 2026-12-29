import { once } from 'node:events';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import type { PdfRenderer } from '../resume/pdf.js';
import { createServer } from './index.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);
const draft = JSON.stringify({
  language: 'pt',
  job: 'Vaga',
  sections: ['header'],
  links: [],
  bullets: [],
});

let dataDir: string;
let db: DatabaseSync;
let server: Server;
let pages: string[];

const renderer: PdfRenderer = {
  render: async (html) => {
    pages.push(html);
    return Buffer.from('%PDF-fake');
  },
};

async function start(pdf: PdfRenderer | null = renderer) {
  server = createServer({ db, dataDir, renderer: pdf });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
}

const call = (path: string, init?: RequestInit) => {
  const { port } = server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}/api/resumes/${path}`, init);
};
const post = (id: string) => call(`${id}/pdf`, { method: 'POST' });

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'hw-pdf-'));
  cpSync(fixture, join(dataDir, 'persona'), { recursive: true });
  db = new DatabaseSync(':memory:');
  runMigrations(db, dataDir, undefined, () => {});
  const insert = db.prepare(
    'INSERT INTO resume (id, content_json, state) VALUES (?, ?, ?)',
  );
  insert.run(1, draft, 'ready for review');
  insert.run(2, draft, 'blocked');
  pages = [];
});

afterEach(() => {
  server.close();
  db.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test('renders, stores and streams the PDF', async () => {
  await start();
  expect((await call('1/pdf')).status).toBe(404);

  const path = join(dataDir, 'resumes', '1.pdf');
  const created = await post('1');
  expect(created.status).toBe(200);
  expect(await created.json()).toEqual({ path });
  expect(existsSync(path)).toBe(true);
  expect(
    db.prepare('SELECT pdf_path FROM resume WHERE id = 1').get()?.pdf_path,
  ).toBe(path);

  const file = await call('1/pdf');
  expect(file.status).toBe(200);
  expect(file.headers.get('content-type')).toBe('application/pdf');
  expect(await file.text()).toBe('%PDF-fake');

  // Contact comes from the persona at assembly; the address is never printed.
  expect(pages[0]).toContain('ada@example.com');
  expect(pages[0]).toContain('+1 555 0100');
  expect(pages[0]).not.toContain('Sample Street');
});

test('gives no PDF to a blocked or unknown resume', async () => {
  await start();
  expect((await post('2')).status).toBe(409);
  expect((await post('99')).status).toBe(404);
  expect((await post('abc')).status).toBe(404);
  expect(pages).toEqual([]);
  expect(existsSync(join(dataDir, 'resumes'))).toBe(false);
});

test('refuses an old file once the resume is no longer approved', async () => {
  await start();
  await post('1');
  db.prepare("UPDATE resume SET state = 'blocked' WHERE id = 1").run();

  const res = await call('1/pdf');
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'not_ready_for_review' });
});

test('answers 503 without Chromium', async () => {
  await start(null);
  expect((await post('1')).status).toBe(503);
});

test('refuses a cross-site form POST', async () => {
  await start();
  const res = await call('1/pdf', {
    method: 'POST',
    headers: { origin: 'https://evil.example', 'content-type': 'text/plain' },
  });
  expect(res.status).toBe(415);
  expect(pages).toEqual([]);
});
