import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parse } from 'yaml';
import {
  fromExperience,
  newBullet,
  renameBulletIn,
  settleEvidence,
  slugify,
  toExperience,
} from './experiences';

const source = readFileSync(
  'test/fixtures/persona/valid/experiences/acme.md',
  'utf8',
);
const { schema_version, ...parsed } = parse(source.split('---')[1]!);
const acme = () =>
  fromExperience({ schema_version, slug: 'acme', ...structuredClone(parsed) });

test('a loaded experience goes back unchanged', () => {
  expect(toExperience(acme())).toEqual({ slug: 'acme', ...parsed });
});

test('slugify strips accents and symbols', () => {
  expect(slugify('Ação & Cia. Ltda', '2022-03')).toBe('acao-cia-ltda-2022-03');
  expect(slugify('!!!', '2022-03')).toBe('experience-2022-03');
  expect(slugify('', '')).toBe('experience');
});

test('a blank metric is null and an empty language is dropped', () => {
  const draft = acme();
  draft.bullets[0]!.metric = { pending: false, value: ' ' };
  draft.bullets[0]!.text.pt = '';
  draft.bullets[0]!.tags = ' a, ,b,';

  const [bullet] = toExperience(draft).bullets;

  expect(bullet!.metric).toBeNull();
  expect(Object.keys(bullet!.text)).toEqual(['en']);
  expect(bullet!.tags).toEqual(['a', 'b']);
});

test('newBullet skips ids already in use in any experience', () => {
  const other = acme();
  other.bullets[0]!.id = 'globex-1';

  expect(newBullet([other], 'globex')).toMatchObject({
    id: 'globex-2',
    metric: { pending: true },
    origin: 'user',
    confirmed: false,
  });
});

test('renameBulletIn rewrites or removes evidence', () => {
  const skills = [{ name: 'SQL', evidence: ['a', 'b'] }];

  expect(renameBulletIn(skills, 'a', 'c')[0]!.evidence).toEqual(['c', 'b']);
  expect(renameBulletIn(skills, 'a', '')[0]!.evidence).toEqual(['b']);
});

test('an id passing through a taken one leaves its evidence alone', () => {
  const experience = acme();
  const [first, second] = experience.bullets;
  const skills = [{ evidence: [first!.id] }, { evidence: [second!.id] }];
  second!.evidenceId = second!.id;
  second!.id = first!.id;

  const halfway = settleEvidence([experience], skills);
  expect(halfway.skills).toEqual(skills);

  halfway.experiences[0]!.bullets[1]!.id = `${first!.id}0`;
  const done = settleEvidence(halfway.experiences, halfway.skills);
  expect(done.skills.map((s) => s.evidence)).toEqual([
    [first!.id],
    [`${first!.id}0`],
  ]);
});
