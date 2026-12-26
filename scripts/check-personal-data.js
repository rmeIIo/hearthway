// Personal-data gate (NFR-23). The forbidden terms come from a CI secret and are
// never printed: CI logs of a public repository are readable.
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import process from 'node:process';

const terms = (process.env.PERSONAL_DATA_TERMS ?? '')
  .split('\n')
  .map((term) => term.trim())
  .filter(Boolean);

// Fails closed: a missing secret must not look like a clean repository.
if (!terms.length) {
  console.error('PERSONAL_DATA_TERMS is unset or blank: one term per line.');
  process.exit(1);
}

// No shell, so a term is never interpolated into a command line.
const { status, stdout, stderr, error } = spawnSync(
  'git',
  ['grep', '-l', '-I', '-i', '-F', ...terms.flatMap((term) => ['-e', term])],
  {
    cwd: process.argv[2] ?? process.cwd(),
    encoding: 'utf8',
    maxBuffer: Infinity,
  },
);

// git grep: 0 means matches, 1 means none, anything else is a failure.
if (status === 1) {
  console.log('No personal data found in tracked files.');
} else {
  if (status === 0) console.error(`Personal data found in:\n${stdout}`);
  else console.error(error?.message ?? stderr);
  process.exit(1);
}
