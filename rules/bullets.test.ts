import { expect, test } from 'vitest';
import type { PersonaData } from '../src/persona/index.js';
import { BULLET_MAX_CHARS, bullets } from './bullets.js';

const messages = (text: string, lang: 'pt' | 'en' = 'en') =>
  bullets
    .check(
      {
        language: lang,
        job: '',
        sections: [],
        links: [],
        bullets: [{ bulletId: 'acme-api', lang, text, claims: [] }],
      },
      {} as PersonaData,
    )
    .map((issue) => issue.message);

const fails = (problem: string) => [`bullets.0.text ${problem}`];

test('past tense bullets with a number pass', () => {
  expect(messages('Reduziu o tempo em 40%.', 'pt')).toEqual([]);
  expect(messages('Led a team of 4.')).toEqual([]);
  expect(messages('Reduced latency by 40%.')).toEqual([]);
});

test('a first word that is not past tense fails', () => {
  expect(messages('Reducing latency by 40%.')).toEqual(
    fails('is not past tense'),
  );
  expect(messages('Reduzindo o tempo em 40%.', 'pt')).toEqual(
    fails('is not past tense'),
  );
});

test('a bullet without a number fails', () => {
  expect(messages('Led the team.')).toEqual(fails('has no number'));
});

test('the length limit is inclusive', () => {
  const text = 'Led 4 '.padEnd(BULLET_MAX_CHARS, 'x');
  expect(messages(text)).toEqual([]);
  expect(messages(`${text}x`)).toEqual(fails('is too long'));
});

test('`etc.` fails', () => {
  expect(messages('Built 4 APIs, jobs, etc.')).toEqual(fails('contains etc.'));
});

test('a line break or a leading glyph fails', () => {
  for (const text of ['Led 4 teams.\nBuilt 2 APIs.', '• Led 4 teams.']) {
    expect(messages(text)).toEqual(fails('has sub-bullets'));
  }
});

test('the first person fails', () => {
  for (const [text, lang] of [
    ['I led 4 teams.', 'en'],
    ['Eu reduzi 40%.', 'pt'],
  ] as const) {
    expect(messages(text, lang)).toContain(
      'bullets.0.text is in the first person',
    );
  }
});

test('every bullet issue is a style issue', () => {
  const issues = bullets.check(
    {
      language: 'en',
      job: '',
      sections: [],
      links: [],
      bullets: [
        { bulletId: 'acme-api', lang: 'en', text: 'Leading.', claims: [] },
      ],
    },
    {} as PersonaData,
  );
  expect(issues.map((issue) => issue.kind)).toEqual(['style', 'style']);
});
