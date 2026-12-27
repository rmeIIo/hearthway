import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { loadPersona, PersonaValidationError } from './index.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'persona-'));
  await cp(fixture, dir, { recursive: true });
});

afterEach(() => rm(dir, { recursive: true, force: true }));

async function edit(file: string, from: string, to: string) {
  const target = path.join(dir, file);
  const source = await readFile(target, 'utf8');
  expect(source).toContain(from);
  await writeFile(target, source.replace(from, to));
}

async function failure(): Promise<string> {
  const error = await loadPersona(dir).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(PersonaValidationError);
  return (error as PersonaValidationError).message;
}

test('loads the valid fixture', async () => {
  const { data, personaVersion, sensitivePaths } = await loadPersona(dir);
  expect(data.persona.identity.name).toBe('Ada Example');
  expect(data.preferences.weights.required_skills).toBe(40);
  expect(data.experiences.map((e) => e.slug)).toEqual(['acme', 'globex']);
  expect(data.experiences[0].bullets[1].metric).toBe('PENDING');
  expect(data.skills.skills).toHaveLength(2);
  expect(personaVersion).toMatch(/^[0-9a-f]{64}$/);
  expect(sensitivePaths).toEqual(data.persona.sensitive_fields);
});

test('version ignores formatting and follows values', async () => {
  const before = (await loadPersona(dir)).personaVersion;
  await edit(
    'persona.yaml',
    '  name: Ada Example\n  headline: Backend developer\n',
    '  # comment\n  headline: "Backend developer"\n  name: Ada Example\n',
  );
  await edit('experiences/acme.md', '\n\nNotes here', '\n\nOther notes');
  expect((await loadPersona(dir)).personaVersion).toBe(before);
  await edit('experiences/acme.md', 'job queue', 'worker queue');
  expect((await loadPersona(dir)).personaVersion).not.toBe(before);
});

test.each([
  [
    'experiences/acme.md',
    'metric: 40',
    'metric: lots',
    'experiences/acme.md: bullets.0.metric: must be a number or PENDING',
  ],
  [
    'experiences/acme.md',
    'origin: user',
    'origin: other',
    'experiences/acme.md: bullets.0.origin: ',
  ],
  ['skills.yaml', 'schema_version: 1\n', '', 'skills.yaml: schema_version: '],
  [
    'preferences.yaml',
    'location: 10',
    'location: 9',
    'preferences.yaml: weights: must sum to 100, got 99',
  ],
  [
    'experiences/globex.md',
    'id: globex-draft',
    'id: acme-api',
    'experiences/globex.md: bullets.1.id: duplicate bullet id acme-api',
  ],
  [
    'skills.yaml',
    '[acme-api, globex-reports]',
    '[acme-api, nope]',
    'skills.yaml: skills.1.evidence.1: unknown bullet id nope',
  ],
  [
    'persona.yaml',
    '- contact.email',
    '- contact.documents',
    'persona.yaml: sensitive_fields.0: contact.documents is not in the file',
  ],
  [
    'persona.yaml',
    'phone:',
    'phon:',
    'persona.yaml: contact.phon: unknown field',
  ],
  [
    'experiences/acme.md',
    '---\n',
    '',
    'experiences/acme.md: missing opening --- fence',
  ],
])('%s: %s -> %s', async (file, from, to, expected) => {
  await edit(file, from, to);
  expect(await failure()).toContain(expected);
});

test('reports all issues together, without cascading ones', async () => {
  await edit('experiences/acme.md', 'metric: 40', 'metric: lots');
  await edit('preferences.yaml', 'location: 10', 'location: 9');
  const lines = (await failure()).split('\n');
  expect(lines).toHaveLength(2);
});

test('reports a missing file', async () => {
  await rm(path.join(dir, 'persona.yaml'));
  expect(await failure()).toBe('persona.yaml: file not found');
});

test('accepts CRLF and no experiences', async () => {
  const file = path.join(dir, 'experiences/acme.md');
  const before = (await loadPersona(dir)).personaVersion;
  await writeFile(
    file,
    (await readFile(file, 'utf8')).replaceAll('\n', '\r\n'),
  );
  expect((await loadPersona(dir)).personaVersion).toBe(before);

  await rm(path.join(dir, 'experiences'), { recursive: true });
  await writeFile(
    path.join(dir, 'skills.yaml'),
    'schema_version: 1\nskills: []\n',
  );
  expect((await loadPersona(dir)).data.experiences).toEqual([]);
});

test.each(['role', 'level'])('rejects an empty target.%s', async (field) => {
  const file = path.join(dir, 'persona.yaml');
  const source = await readFile(file, 'utf8');
  const pattern = new RegExp(`(target:[\\s\\S]*?\\b${field}:) .*`);
  expect(source).toMatch(pattern);
  await writeFile(file, source.replace(pattern, '$1 ""'));
  expect(await failure()).toContain(`persona.yaml: target.${field}: `);
});
