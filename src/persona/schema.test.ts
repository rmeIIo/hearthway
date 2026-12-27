import { expect, test } from 'vitest';
import { ExperienceSchema } from './schema.js';

const parses = (extra: object) =>
  ExperienceSchema.safeParse({
    schema_version: 1,
    company: 'Acme',
    role: { en: 'Developer' },
    period: { start: '2022-01', end: 'present' },
    bullets: [
      {
        id: 'a',
        tags: [],
        text: { en: 'Shipped.' },
        metric: 40,
        origin: 'user',
        confirmed: true,
        ...extra,
      },
    ],
  }).success;

test('approximate is an optional boolean', () => {
  expect(parses({ approximate: true })).toBe(true);
  expect(parses({})).toBe(true);
  expect(parses({ approximate: 'yes' })).toBe(false);
});
