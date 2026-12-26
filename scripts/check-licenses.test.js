import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { expect, test } from 'vitest';

const script = fileURLToPath(new URL('./check-licenses.js', import.meta.url));

// Runs the gate on a throwaway project with a single dependency.
function gate(license) {
  const root = mkdtempSync(join(tmpdir(), 'licenses-'));
  const dependency = join(root, 'node_modules', 'fake');
  mkdirSync(dependency, { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'scratch',
      version: '1.0.0',
      private: true,
      dependencies: { fake: '1.0.0' },
    }),
  );
  writeFileSync(
    join(dependency, 'package.json'),
    JSON.stringify({ name: 'fake', version: '1.0.0', license }),
  );
  const { status } = spawnSync(process.execPath, [script, root]);
  rmSync(root, { recursive: true });
  return status;
}

test.each(['MIT', '(MIT AND ISC)', '(MIT OR GPL-3.0)'])(
  'allows %s',
  (license) => {
    expect(gate(license)).toBe(0);
  },
);

test.each([
  '(MIT AND GPL-3.0)',
  '(MIT AND SSPL-1.0)',
  'MIT-CMU',
  'GPL-3.0-only',
  'UNLICENSED',
  undefined,
])('rejects %s', (license) => {
  expect(gate(license)).toBe(1);
});
