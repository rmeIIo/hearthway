import { describe, expect, test } from 'vitest';
import type { Preferences } from '../persona/schema.js';
import { levelOf } from './levels.js';
import { prefilter } from './prefilter.js';

const prefs = (changes: Partial<Preferences> = {}): Preferences => ({
  schema_version: 1,
  location: 'Exampleville',
  remote: 'any',
  level: [],
  blocklist: [],
  allowlist: [],
  weights: {
    required_skills: 40,
    desired_skills: 20,
    seniority: 20,
    domain: 10,
    location: 10,
  },
  ...changes,
});

const run = (
  changes: Partial<Preferences>,
  title: string,
  location: string | null = null,
) => prefilter(prefs(changes))({ title, location });

test.each([
  ['Intern Developer', 'blocklist: intern'],
  ['Internal Tools Developer', null],
  ['C++ Developer', 'blocklist: c++'],
])('blocklist: %s', (title, reason) => {
  expect(run({ blocklist: ['  ', 'intern', 'c++'] }, title)).toBe(reason);
});

test('block wins over allow', () => {
  const lists = { blocklist: ['intern'], allowlist: ['developer'] };
  expect(run(lists, 'intern developer')).toBe('blocklist: intern');
});

test.each([
  [['developer'], 'Sales Manager', 'allowlist: no allowed term'],
  [['full-stack'], 'Full-Stack Engineer', null],
  [[], 'Sales Manager', null],
  [[' '], 'Sales Manager', null],
])('allowlist %j: %s', (allowlist, title, reason) => {
  expect(run({ allowlist }, title)).toBe(reason);
});

test.each([
  ['Intern Developer', 'level: intern not in mid, senior'],
  ['Jr. Developer', 'level: junior not in mid, senior'],
  ['Desenvolvedor Sênior', null],
  ['Desenvolvedor Pleno', null],
  ['Junior/Mid Developer', null],
  ['Developer', null],
])('level: %s', (title, reason) => {
  expect(run({ level: ['Mid', 'senior', 'wizard'] }, title)).toBe(reason);
});

test('ignores preference levels it does not know', () => {
  expect(run({ level: ['wizard'] }, 'Intern Developer')).toBeNull();
});

describe('levelOf', () => {
  test.each([
    ['Estagiário', 'intern'],
    ['internship', 'intern'],
    ['Sr', 'senior'],
    ['staff', 'staff'],
    ['developer', undefined],
  ])('%s', (token, level) => {
    expect(levelOf(token)).toBe(level);
  });
});

const onSite = 'remote: on-site job, persona wants remote';
const excluded = 'remote: remote job, persona excludes remote';

test.each<[Preferences['remote'], string, string | null, string | null]>([
  ['yes', 'Developer', 'Exampleville', onSite],
  ['yes', 'Developer', 'Remoto', null],
  ['yes', 'Remote Developer', 'Otherville', null],
  ['yes', 'Developer', null, null],
  ['no', 'Developer', 'Work from home', excluded],
  ['no', 'Developer (Anywhere)', null, excluded],
  ['no', 'Developer', 'Exampleville', null],
  ['any', 'Developer', 'Remote', null],
  ['any', 'Developer', 'Exampleville, XY', null],
  ['any', 'Developer', null, null],
  [
    'any',
    'Developer',
    'Otherville',
    'location: Otherville is not Exampleville',
  ],
])('remote %s: %s at %s', (remote, title, location, reason) => {
  expect(run({ remote }, title, location)).toBe(reason);
});

test('filters 500 jobs within 5 s', () => {
  const filter = prefilter(
    prefs({
      level: ['mid', 'senior'],
      blocklist: ['intern'],
      allowlist: ['developer', 'backend'],
    }),
  );
  const titles = ['Senior Backend Developer', 'Intern Developer', 'Sales'];
  const start = performance.now();
  const reasons = Array.from({ length: 500 }, (_, i) =>
    filter({
      title: `${titles[i % 3]} ${i}`,
      location: i % 2 ? 'Exampleville' : 'Otherville',
    }),
  );

  expect(performance.now() - start).toBeLessThan(5000);
  expect(reasons).toContain(null);
  expect(reasons).toContain('blocklist: intern');
});
