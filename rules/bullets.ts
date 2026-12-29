import type { Issue, Rule } from './types.js';

// A character budget as a proxy for 2 lines; the PDF render gives real lines.
export const BULLET_MAX_CHARS = 180;

const IRREGULAR_PAST = new Set(
  (
    'began bought brought built chose cut drew drove fought found gave got ' +
    'grew held kept led left made met oversaw paid put ran rebuilt rewrote ' +
    'rose sent set shrank sold sought spent spoke split spun stood taught ' +
    'thought took told undertook upheld won wrote'
  ).split(' '),
);

// ponytail: a suffix heuristic, misses other irregulars and lets through words
// that only look like past ("need", "seu"). A tagger if that bites.
const isPast = (word: string, lang: 'pt' | 'en') =>
  lang === 'en'
    ? word.endsWith('ed') || IRREGULAR_PAST.has(word)
    : /(ou|eu|iu|aram|eram|iram)$/.test(word);

export const bullets: Rule = {
  id: 'bullet',
  check(draft) {
    return draft.bullets.flatMap(({ bulletId, lang, text }, i) => {
      const first = /\p{L}+/u.exec(text)?.[0].toLowerCase() ?? '';
      const checks: [boolean, string][] = [
        [!isPast(first, lang), 'is not past tense'],
        [!/\d/.test(text), 'has no number'],
        [text.length > BULLET_MAX_CHARS, 'is too long'],
        [/(?<!\p{L})etc\./iu.test(text), 'contains etc.'],
        [/[\n\r]|^\s*[-*•·‣◦▪–—>]/.test(text), 'has sub-bullets'],
        [
          /^[^\p{L}\d]*(i|eu)(?![\p{L}\d])/iu.test(text),
          'is in the first person',
        ],
      ];
      return checks.flatMap(([failed, problem]): Issue[] =>
        failed
          ? [
              {
                rule: 'bullet',
                bulletId,
                kind: 'style',
                message: `bullets.${i}.text ${problem}`,
              },
            ]
          : [],
      );
    });
  },
};
