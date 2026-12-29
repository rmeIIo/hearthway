// License gate (NFR-22). Replaces the checker's --onlyAllow, which matches by
// substring and so lets "(MIT AND GPL-3.0)" or "MIT-CMU" through.
import console from 'node:console';
import process from 'node:process';
import { init } from 'license-checker-rseidelsohn';
import parse from 'spdx-expression-parse';

const allowed = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Unlicense',
]);

// Reviewed exceptions, all development-only. None is copyleft except axe-core
// (MPL-2.0, file-level), pulled in unmodified by eslint-plugin-jsx-a11y.
const excludePackages =
  'argparse@2.0.1;argparse@3.0.5;axe-core@4.14.1;caniuse-lite;spdx-exceptions@2.5.0;spdx-ranges@2.1.1';

// AND needs both sides, OR needs one, "WITH <exception>" is not on the list.
const satisfies = (node) => {
  if (node.conjunction === 'and')
    return satisfies(node.left) && satisfies(node.right);
  if (node.conjunction === 'or')
    return satisfies(node.left) || satisfies(node.right);
  return allowed.has(node.license) && !node.exception;
};

// Anything unparseable fails: UNKNOWN, UNLICENSED, guesses such as "MIT*".
const permitted = (license) => {
  try {
    return satisfies(parse(license));
  } catch {
    return false;
  }
};

const start = process.argv[2] ?? process.cwd();

init(
  { start, excludePackages, excludePrivatePackages: true },
  (error, packages) => {
    if (error) throw error;
    const entries = Object.entries(packages);
    // An empty tree means nothing was installed, not that everything is fine.
    const rejected = entries.filter(
      ([, { licenses }]) => ![licenses].flat().every(permitted),
    );
    for (const [name, { licenses }] of rejected) {
      console.error(
        `${name} is licensed under "${licenses}", which is not allowed.`,
      );
    }
    if (!entries.length) console.error(`No packages found in ${start}.`);
    if (rejected.length || !entries.length) process.exit(1);
    console.log(`${entries.length} packages, all licenses allowed.`);
  },
);
