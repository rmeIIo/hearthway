import { expect, test } from 'vitest';
import type { PersonaData } from '../persona/schema.js';
import { eligibleBullets, languageGap, rankCandidates } from './select.js';

type Bullet = PersonaData['experiences'][number]['bullets'][number];

const bullet = (id: string, extra: Partial<Bullet> = {}): Bullet => ({
  id,
  tags: [],
  text: { en: `Shipped ${id}` },
  metric: 1,
  origin: 'user',
  confirmed: true,
  ...extra,
});

const persona = (
  bullets: Bullet[],
  role: { pt?: string; en?: string } = { en: 'Developer' },
) =>
  ({
    persona: { languages: ['en'] },
    experiences: [{ slug: 'acme', role, bullets }],
  }) as unknown as PersonaData;

const ids = (candidates: { bullet: Bullet }[]) =>
  candidates.map((c) => c.bullet.id);

test('excludes unconfirmed, PENDING and untranslated bullets', () => {
  const { candidates, excluded } = eligibleBullets(
    persona([
      bullet('ok'),
      bullet('draft', { confirmed: false }),
      bullet('pending', { metric: 'PENDING' }),
      bullet('pt-only', { text: { pt: 'Entreguei' } }),
    ]),
    'en',
  );

  expect(ids(candidates)).toEqual(['ok']);
  expect(excluded).toEqual([
    { bulletId: 'draft', reason: 'not confirmed' },
    { bulletId: 'pending', reason: 'metric PENDING' },
    { bulletId: 'pt-only', reason: 'no text in en' },
  ]);
});

test('reports a missing language or role text', () => {
  expect(languageGap(persona([]), 'en')).toBeNull();
  expect(languageGap(persona([]), 'pt')).toMatch(/does not list/);
  expect(languageGap(persona([], { pt: 'Dev' }), 'en')).toMatch(/acme/);
});

test('ranks a bullet tagged with a job term first and keeps ties in order', () => {
  const { candidates } = eligibleBullets(
    persona([
      bullet('a'),
      bullet('b', { text: { en: 'Wrote services for the team' } }),
      bullet('c'),
      bullet('tagged', { tags: ['Go'] }),
    ]),
    'en',
  );

  expect(
    ids(rankCandidates(candidates, 'Go developer for the services team.')),
  ).toEqual(['tagged', 'b', 'a', 'c']);
});

test('caps the candidates at 40', () => {
  const many = Array.from({ length: 41 }, (_, i) => bullet(`b${i}`));
  const { candidates } = eligibleBullets(persona(many), 'en');

  expect(rankCandidates(candidates, '')).toHaveLength(40);
});
