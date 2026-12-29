import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const REQUIRED = [
  'README.md',
  'docs/install.md',
  'docs/persona-guide.md',
  'docs/connector-guide.md',
  'docs/privacy.md',
  'docs/sources.md',
];

const root = new URL('../', import.meta.url);

test.each(REQUIRED)('%s exists and its relative links resolve', (doc) => {
  const url = new URL(doc, root);
  // Inline links only; web links and same-page anchors are not checked.
  const links = [...readFileSync(url, 'utf8').matchAll(/\]\(([^)\s]+)\)/g)]
    .map(([, link]) => link!)
    .filter((link) => !/^([a-z]+:|#)/i.test(link));

  const broken = links.filter(
    (link) => !existsSync(fileURLToPath(new URL(link.split('#')[0]!, url))),
  );

  expect(broken).toEqual([]);
});
