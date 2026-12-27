import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { contrastRatio } from './contrast';

const css = readFileSync(new URL('./global.css', import.meta.url), 'utf8');

function token(name: string): string {
  const value = new RegExp(`--color-${name}: (#[0-9a-f]{6});`).exec(css)?.[1];
  if (!value) throw new Error(`Missing colour token: ${name}`);
  return value;
}

test('matches known ratios', () => {
  expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21);
  expect(contrastRatio('#ffffff', '#ffffff')).toBe(1);
});

test.each([
  ['text', 4.5],
  ['link', 4.5],
  ['muted', 4.5],
  ['border', 3],
  ['focus', 3],
])('%s has at least %s:1 against the background', (name, min) => {
  expect(contrastRatio(token(name), token('bg'))).toBeGreaterThanOrEqual(min);
});
