import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { loadPersona } from './index.js';

const example = fileURLToPath(
  new URL('../../examples/persona', import.meta.url),
);

test('the example persona is valid and fictional', async () => {
  const { data } = await loadPersona(example);
  expect(data.persona.languages).toEqual(['pt', 'en']);
  expect(data.experiences[0].role.pt).toBeTruthy();
  expect(data.experiences[0].role.en).toBeTruthy();
  expect(data.persona.contact.email).toMatch(/@example\.com$/);
});
