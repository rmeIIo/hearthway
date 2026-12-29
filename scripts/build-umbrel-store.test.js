import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { URL } from 'node:url';
import { afterAll, expect, test } from 'vitest';
import { parse } from 'yaml';
import { buildStore } from './build-umbrel-store.js';

const out = mkdtempSync(path.join(tmpdir(), 'hw-store-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));
buildStore(out);

const read = (file) => readFileSync(path.join(out, file), 'utf8');

test('writes a store manifest whose id prefixes the app id', () => {
  const store = parse(read('umbrel-app-store.yml'));
  expect(store).toEqual({ id: 'hearthway', name: 'Hearthway' });
  expect(parse(read('hearthway/umbrel-app.yml')).id).toBe(store.id);
});

test('copies the app package unchanged', () => {
  const original = new URL(
    '../umbrel/hearthway/umbrel-app.yml',
    import.meta.url,
  );
  expect(read('hearthway/umbrel-app.yml')).toBe(readFileSync(original, 'utf8'));
  expect(existsSync(path.join(out, 'hearthway/docker-compose.yml'))).toBe(true);
});
