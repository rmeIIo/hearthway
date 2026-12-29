import type { PersonaData } from '../src/persona/index.js';
import type { Issue, ResumeDraft, Rule } from './types.js';

const MAX_TERMS = 15;

const STOPWORDS = new Set(
  (
    'the and for with you our are will that this from have your who can all ' +
    'not but has was its ' +
    'com para uma que dos das por como mais nos nas seu sua não são você ' +
    'ser ter aos pela pelo'
  ).split(' '),
);

// Trailing dots are punctuation; inner and leading ones are kept (node.js, .net).
export const tokens = (text: string) =>
  (text.toLowerCase().match(/[\p{L}\p{N}+#.]+/gu) ?? []).map((token) =>
    token.replace(/\.+$/, ''),
  );

// ponytail: the top frequent words stand in for keywords, so a common word of
// the job ("team") counts as a term and two-letter ones ("go", "c#") do not.
// A vocabulary or the match engine (#33) if that bites.
const terms = (job: string) => {
  const counts = new Map<string, number>();
  for (const token of tokens(job)) {
    if (token.length >= 3 && !STOPWORDS.has(token)) {
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }
  // The sort is stable: ties keep the first-seen order.
  return [...counts]
    .sort(([, a], [, b]) => b - a)
    .slice(0, MAX_TERMS)
    .map(([term]) => term);
};

// Unconfirmed bullets are not facts (BR-02), so they are not evidence.
const evidenceOf = ({ skills, experiences }: PersonaData) =>
  new Set(
    [
      ...skills.skills.flatMap(({ name, evidence }) => [name, ...evidence]),
      ...experiences.flatMap(({ role, bullets }) => [
        ...Object.values(role),
        ...bullets
          .filter((bullet) => bullet.confirmed)
          .flatMap(({ text, tags }) => [...Object.values(text), ...tags]),
      ]),
    ].flatMap(tokens),
  );

/** Job terms the draft does not use. Information only: nothing is added. */
export function keywordGaps(draft: ResumeDraft, persona: PersonaData) {
  const used = new Set(draft.bullets.flatMap(({ text }) => tokens(text)));
  const evidence = evidenceOf(persona);
  return terms(draft.job)
    .filter((term) => !used.has(term))
    .map((term) => ({ term, hasEvidence: evidence.has(term) }));
}

export const keywords: Rule = {
  id: 'keywords',
  check(draft, persona) {
    const evidence = evidenceOf(persona);
    const unproven = new Set(
      terms(draft.job).filter((term) => !evidence.has(term)),
    );
    return draft.bullets.flatMap(({ bulletId, text }, i): Issue[] =>
      tokens(text).some((token) => unproven.has(token))
        ? [
            {
              rule: 'keywords',
              bulletId,
              message: `bullets.${i}.text has a job term without persona evidence`,
            },
          ]
        : [],
    );
  },
};
