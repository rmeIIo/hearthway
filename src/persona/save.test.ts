import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { loadPersona, PersonaValidationError, savePersona } from './index.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);
let root: string;
let dir: string;

beforeEach(async () => {
  // backups/ is a sibling of the persona directory, so each test gets a root.
  root = await mkdtemp(path.join(tmpdir(), 'persona-'));
  dir = path.join(root, 'persona');
  await cp(fixture, dir, { recursive: true });
});

afterEach(() => rm(root, { recursive: true, force: true }));

/** Every path under the data directory, with file contents. */
async function snapshot() {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return Promise.all(
    entries
      .map((e) => [path.join(e.parentPath, e.name), e.isFile()] as const)
      .sort()
      .map(async ([file, isFile]) => [
        file,
        isFile ? await readFile(file, 'utf8') : '',
      ]),
  );
}

const bundle = async () => structuredClone((await loadPersona(dir)).data);

test('saving the loaded bundle keeps the version and the bodies', async () => {
  const before = await loadPersona(dir);
  const body = async () =>
    (await readFile(path.join(dir, 'experiences/acme.md'), 'utf8')).split(
      '\n---\n',
    )[1];
  const notes = await body();
  expect(notes?.trim()).not.toBe('');

  const saved = await savePersona(dir, await bundle());

  expect(saved.personaVersion).toBe(before.personaVersion);
  expect((await loadPersona(dir)).personaVersion).toBe(before.personaVersion);
  expect(await body()).toBe(notes);
  expect(await readdir(root)).toEqual(['persona']);
});

test('an invalid bundle changes nothing', async () => {
  const input = await bundle();
  Reflect.deleteProperty(input.persona.identity, 'name');
  const before = await snapshot();

  const error = await savePersona(dir, input).catch((e: unknown) => e);

  expect(error).toBeInstanceOf(PersonaValidationError);
  expect((error as PersonaValidationError).issues).toEqual([
    expect.objectContaining({ file: 'persona.yaml', path: 'identity.name' }),
  ]);
  expect(await snapshot()).toEqual(before);
});

test('removing an experience deletes its file after a backup', async () => {
  const input = await bundle();
  input.experiences = input.experiences.filter((e) => e.slug !== 'globex');
  input.skills.skills = [];

  await savePersona(dir, input);

  expect(await readdir(path.join(dir, 'experiences'))).toEqual(['acme.md']);
  const [backup] = await readdir(path.join(root, 'backups'));
  expect(
    await readdir(path.join(root, 'backups', backup!, 'experiences')),
  ).toContain('globex.md');
});

test.each(['../x', 'Acme', 'acme', undefined])(
  'refuses slug %s',
  async (slug) => {
    const input = await bundle();
    Object.assign(input.experiences[1]!, { slug });
    const before = await snapshot();

    await expect(savePersona(dir, input)).rejects.toThrow('1.slug');
    expect(await snapshot()).toEqual(before);
  },
);

test('a bundle without experiences is refused, not emptied', async () => {
  const input = await bundle();
  Reflect.deleteProperty(input, 'experiences');

  await expect(savePersona(dir, input)).rejects.toThrow('must be an array');
});
