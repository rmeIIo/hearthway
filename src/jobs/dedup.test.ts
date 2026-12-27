import { describe, expect, test } from 'vitest';
import { canonicalUrl, dedupHash } from './dedup.js';

const base = 'https://x.test/jobs/1';

describe('canonicalUrl', () => {
  test.each([
    [`${base}?utm_source=x&fbclid=y`, base],
    [`${base}?UTM_SOURCE=x&utm_medium=y`, base],
    [`${base}?trackingId=a&GCLID=b&gh_src=c`, base],
    [`${base}?id=7`, `${base}?id=7`],
    [`${base}?ref=12345&ref_src=a`, `${base}?ref=12345&ref_src=a`],
    [`${base}#apply`, base],
    [`${base}?b=2&a=1`, `${base}?a=1&b=2`],
    // Sorting is by key only, so repeated keys keep their order.
    [`${base}?b=0&a=2&a=1`, `${base}?a=2&a=1&b=0`],
    [`${base}//`, base],
    ['https://x.test/', 'https://x.test/'],
    ['HTTPS://Example.COM/Jobs/1', 'https://example.com/Jobs/1'],
    [`${base}?q=a%20b`, `${base}?q=a+b`],
  ])('%s', (raw, expected) => {
    expect(canonicalUrl(raw)).toBe(expected);
    expect(canonicalUrl(expected)).toBe(expected);
  });

  test.each(['mailto:a@x.test', 'javascript:alert(1)', 'not a url', ''])(
    'rejects %j',
    (raw) => {
      expect(canonicalUrl(raw)).toBeNull();
    },
  );
});

describe('dedupHash', () => {
  const hash = (title: string, location?: string | null) =>
    dedupHash('Acme', title, location);

  test.each([
    ['Café Ltda', 'cafe ltda'],
    ['Senior  Dev!', ' senior dev '],
    ['ISTANBUL', 'istanbul'],
    ['İstanbul', 'istanbul'],
  ])('%s equals %s', (a, b) => {
    expect(hash(a)).toBe(hash(b));
  });

  test('null, undefined and empty location are equal', () => {
    expect(hash('Dev', null)).toBe(hash('Dev', ''));
    expect(hash('Dev', undefined)).toBe(hash('Dev', null));
  });

  test('keeps different jobs apart', () => {
    expect(hash('C++ Engineer')).not.toBe(hash('C# Engineer'));
    expect(hash('Dev', 'Lisbon')).not.toBe(hash('Dev', 'Porto'));
    expect(dedupHash('a b', 'c', null)).not.toBe(dedupHash('a', 'b c', null));
  });

  test('is null without a company or a title', () => {
    expect(hash('')).toBeNull();
    expect(hash('!!!')).toBeNull();
    expect(dedupHash('', 'Dev', null)).toBeNull();
  });

  test.each(['Разработчик', '開発者'])('hashes %s', (title) => {
    expect(hash(title)).toMatch(/^[0-9a-f]{64}$/);
  });
});
