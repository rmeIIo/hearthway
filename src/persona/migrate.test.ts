import {
  cp,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { loadPersona } from './index.js';
import { MIGRATIONS } from './migrate.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);
const files = ['persona.yaml', 'experiences/acme.md'];
let root: string;
let dir: string;

beforeEach(async () => {
  // backups/ is a sibling of the persona directory, so each test gets a root.
  root = await mkdtemp(path.join(tmpdir(), 'persona-'));
  dir = path.join(root, 'persona');
  await cp(fixture, dir, { recursive: true });
});

afterEach(async () => {
  MIGRATIONS.persona.length = 0;
  MIGRATIONS.experience.length = 0;
  await rm(root, { recursive: true, force: true });
});

const read = (file: string, base = dir) =>
  readFile(path.join(base, file), 'utf8');

const contents = () => Promise.all(files.map((file) => read(file)));

async function setVersion(file: string, version: number) {
  const source = await read(file);
  await writeFile(
    path.join(dir, file),
    source.replace('schema_version: 1', `schema_version: ${version}`),
  );
}

test('migrates old files after copying the directory', async () => {
  MIGRATIONS.persona.push({ from: 0, up: (doc) => doc });
  MIGRATIONS.experience.push({
    from: 0,
    up: (doc) => ({ ...doc, company: 'Migrated Co.' }),
  });
  await Promise.all(files.map((file) => setVersion(file, 0)));
  const before = await contents();

  const { data } = await loadPersona(dir);

  expect(data.experiences[0].company).toBe('Migrated Co.');
  const [backup] = await readdir(path.join(root, 'backups'));
  expect(backup).toMatch(/^persona-\d{4}-\d\d-\d\dT[\d-]+Z-v0$/);
  const copy = path.join(root, 'backups', backup);
  expect(await Promise.all(files.map((f) => read(f, copy)))).toEqual(before);
  const [persona, acme] = await contents();
  expect(persona).toContain('schema_version: 1');
  expect(acme).toContain('company: Migrated Co.');
  expect(acme).toContain('Notes here are ignored by the loader.');
});

test('a throwing migration writes nothing', async () => {
  MIGRATIONS.persona.push({ from: 0, up: (doc) => doc });
  MIGRATIONS.experience.push({
    from: 0,
    up: () => {
      throw new Error('boom');
    },
  });
  await Promise.all(files.map((file) => setVersion(file, 0)));
  const before = await contents();

  await expect(loadPersona(dir)).rejects.toThrow(
    'experiences/acme.md: schema_version: migration from 0 failed: boom',
  );
  expect(await contents()).toEqual(before);
  expect(await readdir(root)).toEqual(['persona']);
});

test('a migrated persona that fails validation writes nothing', async () => {
  MIGRATIONS.persona.push({ from: 0, up: (doc) => ({ ...doc, extra: 1 }) });
  await setVersion('persona.yaml', 0);
  const before = await contents();

  await expect(loadPersona(dir)).rejects.toThrow(
    'persona.yaml: extra: unknown field',
  );
  expect(await contents()).toEqual(before);
  expect(await readdir(root)).toEqual(['persona']);
});

test('refuses data from a newer version', async () => {
  await setVersion('persona.yaml', 2);

  await expect(loadPersona(dir)).rejects.toThrow(
    /^persona.yaml: schema_version: data is from a newer version \(2\), this app supports up to 1$/,
  );
  expect(await readdir(root)).toEqual(['persona']);
});
