import { expect, test } from 'vitest';
import { detectLang } from './lang.js';

const pt =
  'Você vai trabalhar com uma equipe de produto para melhorar a plataforma. Não exigimos diploma.';
const en =
  'You will work with our product team and build the platform for customers.';

test.each([
  ['PT text with accents', pt, 'pt'],
  ['decomposed accents', 'não não você'.normalize('NFD'), 'pt'],
  ['EN text', en, 'en'],
  ['mixed text', 'de com para the and with', null],
  ['too few hits', 'the and Developer', null],
  ['empty string', '', null],
  ['title-only text', 'Senior Backend Developer', null],
])('%s', (_name, text, expected) => {
  expect(detectLang(text)).toBe(expected);
});
