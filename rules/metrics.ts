import { findBullet, parseNumber } from './facts.js';
import type { Issue, Rule } from './types.js';

const magnitude = (value: number) => Math.floor(Math.log10(value));

// Unknown bullet ids are reported by the facts rule.
export const metrics: Rule = {
  id: 'metrics',
  check(draft, persona) {
    return draft.bullets.flatMap((drafted, i) => {
      const bullet = findBullet(persona, drafted.bulletId)?.bullet;
      if (!bullet) return [];
      const issues: Issue[] = [];
      const report = (field: string, problem: string) => {
        issues.push({
          rule: 'metrics',
          bulletId: drafted.bulletId,
          message: `bullets.${i}.${field} ${problem}`,
        });
      };

      const { metric, approximate } = bullet;
      if (metric === 'PENDING') report('bulletId', 'has a pending metric');

      for (const [, token] of drafted.text.matchAll(/~(\d+(?:[.,]\d+)*)/g)) {
        if (!approximate) {
          report('text', 'has an approximate number that is not authorized');
        } else if (
          metric !== 'PENDING' &&
          magnitude(parseNumber(token!)) !== magnitude(metric)
        ) {
          report('text', 'has an approximate number of another magnitude');
        }
      }
      return issues;
    });
  },
};
