import type { Experience, PersonaData } from '../src/persona/index.js';
import type { Issue, Rule } from './types.js';

// Plain or grouped by thousands (1.200, 1,200), with an optional decimal part.
const GROUPED = /^[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*(?:(?!\1)[.,]\d+)?$/;
const PLAIN = /^\d+(?:[.,]\d+)?$/;
const YEAR = /^(19|20)\d{2}$/;
// Right after a number. The lookahead spares units such as `ms` and `MB`.
const SCALE =
  /^[\s-]?(?:[kKMB]|[Mm][Ii][Ll]|[Mm][Ii][Ll](?:[Hh][ÃãAa][Oo]|[Hh][ÕõOo][Ee][Ss])|[Bb][Ii][Ll](?:[Hh][ÃãAa][Oo]|[Hh][ÕõOo][Ee][Ss])|[Tt]housands?|THOUSAND|[MmBb]illions?|MILLION|BILLION)(?![\p{L}\d])/u;

export const parseNumber = (token: string) => {
  const grouped = GROUPED.exec(token);
  if (grouped) {
    return Number(token.replaceAll(grouped[1]!, '').replace(',', '.'));
  }
  return PLAIN.test(token) ? Number(token.replace(',', '.')) : NaN;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Digits inside a known tech name (S3, OAuth2) are not metrics. */
const maskTech = (text: string, name: string) =>
  /\d/.test(name)
    ? text.replace(
        new RegExp(
          `(?<![\\p{L}\\d])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`,
          'giu',
        ),
        ' ',
      )
    : text;

export const findBullet = (persona: PersonaData, id: string) => {
  for (const experience of persona.experiences) {
    const bullet = experience.bullets.find((b) => b.id === id);
    if (bullet) return { experience, bullet };
  }
  return undefined;
};

const inPeriod = (year: number, { start, end }: Experience['period']) =>
  year >= Number(start.slice(0, 4)) &&
  year <=
    (end === 'present' ? new Date().getFullYear() : Number(end.slice(0, 4)));

// ponytail: only claims the generator tags are checked, so an untagged tech or
// role gets through (add a vocabulary scan when #42 lands). Numbers written as
// words are not understood either.
export const facts: Rule = {
  id: 'facts',
  check(draft, persona) {
    return draft.bullets.flatMap((drafted, i) => {
      const issues: Issue[] = [];
      const report = (field: string, problem: string) => {
        issues.push({
          rule: 'facts',
          bulletId: drafted.bulletId,
          message: `bullets.${i}.${field} ${problem}`,
        });
      };

      const found = findBullet(persona, drafted.bulletId);
      if (!found) {
        report('bulletId', 'is not in the persona');
        return issues;
      }
      const { experience, bullet } = found;
      if (!bullet.confirmed) report('bulletId', 'is not confirmed');

      let text = drafted.text;
      drafted.claims.forEach(({ kind, value }, j) => {
        const known =
          kind === 'role'
            ? Object.values(experience.role)
            : persona.skills.skills.map((skill) => skill.name);
        if (!known.some((name) => same(name, value))) {
          report(`claims.${j}.value`, `is not a ${kind} in the persona`);
        } else if (kind === 'tech') {
          text = maskTech(text, value);
        }
      });

      for (const match of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
        const [token] = match;
        // Scaled numbers always fail, `~` or not: 40k is not the metric 40.
        if (SCALE.test(text.slice(match.index + token.length))) {
          report('text', 'has a number with a scale suffix or word');
        } else if (YEAR.test(token)) {
          if (!inPeriod(Number(token), experience.period)) {
            report('text', 'has a year outside the experience period');
          }
          // A `~` number is approximate: the metrics rule (BR-03) judges it.
        } else if (
          text[match.index - 1] !== '~' &&
          parseNumber(token) !== bullet.metric
        ) {
          report('text', 'has a number that is not the bullet metric');
        }
      }
      return issues;
    });
  },
};
