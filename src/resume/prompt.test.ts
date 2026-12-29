import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { loadPersona } from '../persona/load.js';
import { buildResumePrompt, SYSTEM_PROMPT } from './prompt.js';
import { candidateText, eligibleBullets } from './select.js';

const fixture = fileURLToPath(
  new URL('../../test/fixtures/persona/valid', import.meta.url),
);

test('appends the feedback messages without any bullet text', async () => {
  const { data } = await loadPersona(fixture);
  const { candidates } = eligibleBullets(data, 'en');
  const job = { title: 'Developer', description: 'We use TypeScript.' };
  const message = 'bullets.0.text has no number';

  const { system } = buildResumePrompt(job, candidates, [
    { rule: 'bullet', bulletId: 'acme-api', message },
  ]);

  expect(system).toContain(
    `previous selection was rejected for: bullet: ${message}`,
  );
  for (const { bullet, lang } of candidates) {
    expect(system).not.toContain(candidateText(bullet, lang));
  }
  expect(buildResumePrompt(job, candidates).system).toBe(SYSTEM_PROMPT);
});
