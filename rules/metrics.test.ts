import { beforeAll, expect, test } from 'vitest';
import { loadPersona, type PersonaData } from '../src/persona/index.js';
import { metrics } from './metrics.js';

let persona: PersonaData;

beforeAll(async () => {
  ({ data: persona } = await loadPersona('test/fixtures/persona/valid'));
});

// The first fixture bullet (`acme-api`, metric 40) with the given overrides.
const messages = (
  text: string,
  patch: { metric?: number | 'PENDING'; approximate?: boolean } = {},
) => {
  const data = structuredClone(persona);
  const bullet = data.experiences[0]!.bullets[0]!;
  Object.assign(bullet, patch);
  return metrics
    .check(
      {
        language: 'en',
        job: '',
        sections: [],
        links: [],
        bullets: [{ bulletId: bullet.id, lang: 'en', text, claims: [] }],
      },
      data,
    )
    .map((issue) => issue.message);
};

const pending = 'bullets.0.bulletId has a pending metric';
const unauthorized =
  'bullets.0.text has an approximate number that is not authorized';
const magnitude =
  'bullets.0.text has an approximate number of another magnitude';

test('a pending metric fails, with or without a number', () => {
  expect(messages('Shipped.', { metric: 'PENDING' })).toEqual([pending]);
  expect(messages('Cut by ~40%.', { metric: 'PENDING' })).toEqual([
    pending,
    unauthorized,
  ]);
});

test('the exact metric passes', () => {
  expect(messages('Cut by 40%.')).toEqual([]);
});

test('an approximate number needs the flag', () => {
  expect(messages('Cut by ~40%.')).toEqual([unauthorized]);
  expect(messages('Cut by ~40%.', { approximate: false })).toEqual([
    unauthorized,
  ]);
});

test('an authorized approximate number keeps the magnitude', () => {
  const approximate = true;
  expect(messages('Cut by ~50%.', { approximate })).toEqual([]);
  expect(messages('~1.000 users.', { approximate, metric: 1200 })).toEqual([]);
  for (const text of ['Cut by ~4%.', 'Cut by ~400%.']) {
    expect(messages(text, { approximate })).toEqual([magnitude]);
  }
});
