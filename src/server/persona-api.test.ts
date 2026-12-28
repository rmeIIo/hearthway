import { once } from 'node:events';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMigrations } from '../db/migrate.js';
import { createServer } from './index.js';
import { createLogger } from './logger.js';
import { findExamplesDir } from './persona-api.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);
let dataDir: string;
let server: Server;
let url: string;
let lines: string[];
let db: DatabaseSync;

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'persona-api-'));
  await cp(fixture, path.join(dataDir, 'persona'), { recursive: true });
  lines = [];
  const logger = createLogger({ secrets: [], sink: (l) => lines.push(l) });
  // In memory, so that snapshot() sees only the persona files.
  db = new DatabaseSync(':memory:');
  runMigrations(db, dataDir, undefined, () => {});
  server = createServer({ logger, dataDir, db });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/persona`;
});

afterEach(async () => {
  server.close();
  await once(server, 'close');
  db.close();
  await rm(dataDir, { recursive: true, force: true });
});

const get = async () => {
  const res = await fetch(url);
  return { status: res.status, body: await res.json() };
};

const put = async (body: string, type = 'application/json') => {
  const res = await fetch(url, {
    method: 'PUT',
    headers: { 'content-type': type },
    body,
  });
  return { status: res.status, body: await res.json() };
};

/** Every path under the data directory, with file contents. */
async function snapshot() {
  const entries = await readdir(dataDir, {
    recursive: true,
    withFileTypes: true,
  });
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

test('GET returns the persona and its version', async () => {
  const { status, body } = await get();

  expect(status).toBe(200);
  expect(body.data.persona.identity.name).toBe('Ada Example');
  expect(body.personaVersion).toMatch(/^[0-9a-f]{64}$/);
});

test('GET without persona.yaml returns 404', async () => {
  await rm(path.join(dataDir, 'persona/persona.yaml'));

  expect(await get()).toEqual({ status: 404, body: { error: 'no_persona' } });
});

test('PUT writes the bundle and changes the version', async () => {
  const { data, personaVersion } = (await get()).body;
  data.persona.identity.name = 'Grace Example';

  const saved = await put(JSON.stringify(data));

  expect(saved.status).toBe(200);
  expect(saved.body.personaVersion).not.toBe(personaVersion);
  expect((await get()).body.personaVersion).toBe(saved.body.personaVersion);
});

/** A match of an already triaged job, scored against `hash`. */
function insertMatch(hash: string) {
  db.prepare(
    "INSERT OR IGNORE INTO persona_version (hash, loaded_at) VALUES (?, '')",
  ).run(hash);
  const job = db
    .prepare(
      `INSERT INTO job (title, company, status)
        VALUES ('Developer', 'Initech', 'triaged')`,
    )
    .run().lastInsertRowid;
  db.prepare(
    `INSERT INTO job_match (job_id, persona_hash, score, breakdown_json,
      gaps_json, model, prompt_version, created_at, stale)
      VALUES (?, ?, 70, '{}', '[]', 'm1', 'p1', '', 0)`,
  ).run(job, hash);
}

const stale = () =>
  db
    .prepare('SELECT stale FROM job_match ORDER BY id')
    .all()
    .map((row) => row.stale);

test('marks matches stale when the persona is saved', async () => {
  const { data, personaVersion } = (await get()).body;
  insertMatch(personaVersion);
  data.persona.identity.name = 'Grace Example';

  expect((await put(JSON.stringify(data))).status).toBe(200);

  expect(stale()).toEqual([1]);
});

test('saving the same persona marks nothing', async () => {
  const { data, personaVersion } = (await get()).body;
  insertMatch(personaVersion);

  expect((await put(JSON.stringify(data))).status).toBe(200);

  expect(stale()).toEqual([0]);
});

test('an invalid persona marks nothing', async () => {
  const { data } = (await get()).body;
  insertMatch('older');
  data.persona.identity.name = '';

  expect((await put(JSON.stringify(data))).status).toBe(422);

  expect(stale()).toEqual([0]);
});

test('PUT with an empty name names the field and changes nothing', async () => {
  const { data } = (await get()).body;
  data.persona.identity.name = '';
  data.experiences = [];
  const before = await snapshot();

  const { status, body } = await put(JSON.stringify(data));

  expect(status).toBe(422);
  expect(body.error).toBe('invalid_persona');
  expect(body.issues).toContainEqual(
    expect.objectContaining({ file: 'persona.yaml', path: 'identity.name' }),
  );
  expect(await snapshot()).toEqual(before);
});

test.each(['role', 'level'])(
  'PUT refuses an empty target.%s',
  async (field) => {
    const { data } = (await get()).body;
    data.persona.target[field] = '';
    const before = await snapshot();

    const { status, body } = await put(JSON.stringify(data));

    expect(status).toBe(422);
    expect(body.issues).toContainEqual(
      expect.objectContaining({
        file: 'persona.yaml',
        path: `target.${field}`,
      }),
    );
    expect(await snapshot()).toEqual(before);
  },
);

test('PUT refuses a slug that escapes the directory', async () => {
  const { data } = (await get()).body;
  data.experiences[0].slug = '../x';
  const before = await snapshot();

  const { status, body } = await put(JSON.stringify(data));

  expect(status).toBe(422);
  expect(body.issues).toContainEqual(
    expect.objectContaining({ path: '0.slug' }),
  );
  expect(await snapshot()).toEqual(before);
});

test.each([
  ['invalid JSON', '{"persona":', 'application/json', 400],
  ['text/plain', '{}', 'text/plain', 415],
  ['100 KiB', ' '.repeat(100 * 1024), 'application/json', 413],
])('PUT refuses %s', async (_, body, type, status) => {
  expect((await put(body, type)).status).toBe(status);
});

test('a foreign Host is refused (DNS rebinding)', async () => {
  // fetch does not let the Host header be set.
  const req = request(url, { headers: { host: 'attacker.example' } }).end();
  const [res] = await once(req, 'response');
  res.resume();

  expect(res.statusCode).toBe(403);
});

test('with allowed hosts, the proxy flag does not skip the Host check', async () => {
  // The docker-compose setup: the flag is set only to bind 0.0.0.0.
  const exposed = createServer({
    dataDir,
    behindAuthProxy: true,
    allowedHosts: ['hearthway.example'],
  });
  exposed.listen(0, '127.0.0.1');
  await once(exposed, 'listening');
  const { port } = exposed.address() as AddressInfo;
  const status = async (host: string) => {
    const req = request(`http://127.0.0.1:${port}/api/persona`, {
      headers: { host },
    }).end();
    const [res] = await once(req, 'response');
    res.resume();
    return res.statusCode;
  };

  expect(await status('attacker.example')).toBe(403);
  expect(await status('hearthway.example')).toBe(200);
  expect(await status(`localhost:${port}`)).toBe(200);

  exposed.close();
  await once(exposed, 'close');
});

test('other methods return 405', async () => {
  const res = await fetch(url, { method: 'DELETE' });

  expect(res.status).toBe(405);
  expect(res.headers.get('allow')).toBe('GET, PUT');
});

test('GET example returns the fictional persona and writes nothing', async () => {
  const before = await snapshot();

  const res = await fetch(`${url}/example`);
  const body = await res.json();

  expect(res.status).toBe(200);
  expect(body.data.persona.identity.name).toBe('Alex Sample');
  expect(body.personaVersion).toMatch(/^[0-9a-f]{64}$/);
  expect(await snapshot()).toEqual(before);
});

test.each(['PUT', 'POST'])('%s on the example returns 405', async (method) => {
  const { data } = (await get()).body;
  data.persona.identity.name = 'Grace Example';
  const before = await snapshot();

  const res = await fetch(`${url}/example`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });

  expect(res.status).toBe(405);
  expect(res.headers.get('allow')).toBe('GET');
  expect(await snapshot()).toEqual(before);
});

test.each(['src/server', 'dist/src/server'])(
  'the example is found from %s',
  async (layout) => {
    // dataDir doubles as a throwaway repo root.
    const examples = path.join(dataDir, 'examples/persona');
    await mkdir(examples, { recursive: true });
    const module = path.join(dataDir, layout, 'persona-api.js');

    expect(findExamplesDir(pathToFileURL(module).href)).toBe(examples);
  },
);

test('a foreign Host is refused on the example', async () => {
  const req = request(`${url}/example`, {
    headers: { host: 'attacker.example' },
  }).end();
  const [res] = await once(req, 'response');
  res.resume();

  expect(res.statusCode).toBe(403);
});

test('a hand edit is reloaded on the next GET', async () => {
  const file = path.join(dataDir, 'persona/persona.yaml');
  const source = await readFile(file, 'utf8');
  const { personaVersion } = (await get()).body;

  await writeFile(file, source.replace('name: Ada Example', 'name: ""'));
  const invalid = await get();
  expect(invalid.status).toBe(422);
  expect(invalid.body.issues).toEqual([
    expect.objectContaining({ file: 'persona.yaml', path: 'identity.name' }),
  ]);

  await writeFile(file, source.replace('Ada Example', 'Grace Example'));
  const fixed = await get();
  expect(fixed.status).toBe(200);
  expect(fixed.body.personaVersion).not.toBe(personaVersion);
});

test('body values never reach the logs', async () => {
  const { data } = (await get()).body;
  data.persona.identity.name = 'SEGREDO';
  await put(JSON.stringify(data));
  await put('SEGREDO');

  // One line per request, written when the response closes.
  await expect.poll(() => lines.length).toBe(3);
  expect(lines.join('')).not.toContain('SEGREDO');
});
