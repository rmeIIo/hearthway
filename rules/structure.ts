import type { PersonaData } from '../src/persona/index.js';
import type { Issue, Rule } from './types.js';

export const SECTION_ORDER = [
  'header',
  'summary',
  'experience',
  'projects',
  'skills',
  'education',
];

const MAX_LINKS = 4;

const PROHIBITED =
  /(?<![\p{L}\d])(age|estado\s+civil|marital|cpf|rg)(?![\p{L}\d])/iu;

const issue = (message: string, bulletId?: string): Issue => ({
  rule: 'structure',
  bulletId,
  message,
});

export const structure: Rule = {
  id: 'structure',
  check({ sections, links, bullets }) {
    const issues: Issue[] = [];
    const order = sections.map((name) => SECTION_ORDER.indexOf(name));
    if (order.some((at, i) => at < 0 || at <= (order[i - 1] ?? -1))) {
      issues.push({
        ...issue('sections are not in the expected order'),
        kind: 'style',
      });
    }
    if (links.length > MAX_LINKS) {
      issues.push({ ...issue('links has too many entries'), kind: 'style' });
    }
    bullets.forEach(({ bulletId, text }, i) => {
      if (PROHIBITED.test(text)) {
        issues.push(
          issue(`bullets.${i}.text has prohibited personal data`, bulletId),
        );
      }
    });
    return issues;
  },
};

/** Not part of `check`: the page count only exists after rendering (#47). */
export function pageLimit(
  pages: number,
  data: PersonaData,
  now = new Date(),
): Issue[] {
  const months = data.experiences.map(({ period }) => {
    const [year, month] = period.start.split('-').map(Number);
    return (now.getFullYear() - year!) * 12 + now.getMonth() + 1 - month!;
  });
  const limit = Math.max(0, ...months) < 5 * 12 ? 1 : 2;
  return pages > limit
    ? [issue('pages exceed the limit for the experience length')]
    : [];
}
