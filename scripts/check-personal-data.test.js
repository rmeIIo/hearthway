import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { expect, test } from 'vitest';

const script = fileURLToPath(
  new URL('./check-personal-data.js', import.meta.url),
);

// Runs the gate on a throwaway repository; only `tracked` files are staged.
function run({ files, tracked = Object.keys(files), terms }) {
  const root = mkdtempSync(join(tmpdir(), 'personal-data-'));
  try {
    spawnSync('git', ['init', '-q'], { cwd: root });
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(root, name), content);
    }
    if (tracked.length) spawnSync('git', ['add', ...tracked], { cwd: root });
    const env = { ...process.env, PERSONAL_DATA_TERMS: terms };
    if (terms === undefined) delete env.PERSONAL_DATA_TERMS;
    return spawnSync(process.execPath, [script, root], {
      env,
      encoding: 'utf8',
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Not the term of the manual check (zz-fixture-term): this file is tracked.
const term = 'qq-example-term';

test('passes a clean repository', () => {
  const { status } = run({ files: { 'a.txt': 'nothing here' }, terms: term });
  expect(status).toBe(0);
});

test('fails on a tracked file, listing the path and never the term', () => {
  const { status, stdout, stderr } = run({
    files: { 'leak.txt': 'x QQ-Example-Term x', 'ok.txt': 'ok' },
    terms: `other-term\r\n\r\n  ${term}  \r\n`,
  });
  expect(status).toBe(1);
  expect(stderr).toContain('leak.txt');
  expect(stderr).not.toContain('ok.txt');
  expect((stdout + stderr).toLowerCase()).not.toContain(term);
});

test('ignores untracked files', () => {
  const { status } = run({
    files: { 'a.txt': 'ok', 'untracked.txt': term },
    tracked: ['a.txt'],
    terms: term,
  });
  expect(status).toBe(0);
});

test.each([undefined, '', ' \n\r\n '])(
  'fails closed when the terms are %j',
  (terms) => {
    const { status, stderr } = run({ files: { 'a.txt': 'ok' }, terms });
    expect(status).toBe(1);
    expect(stderr).toContain('PERSONAL_DATA_TERMS');
  },
);

test('matches terms as fixed strings', () => {
  const { status } = run({ files: { 'a.txt': 'axb' }, terms: 'a.b' });
  expect(status).toBe(0);
});
