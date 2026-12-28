import type { Preferences } from '../persona/schema.js';
import type { MatchResult } from './schema.js';

type Criteria = MatchResult['criteria'];

/** Weighted sum of the criteria; a missing required item caps it (BR-09). */
export function finalScore({
  weights,
  criteria,
  gaps,
  ceiling,
}: {
  weights: Preferences['weights'];
  criteria: Criteria;
  gaps: MatchResult['gaps'];
  ceiling: number;
}) {
  const keys = Object.keys(criteria) as (keyof Criteria)[];
  const contributions = {} as Criteria;
  let total = 0;
  for (const key of keys) {
    contributions[key] = (weights[key] * criteria[key]) / 100;
    // Summed as integers, so a float error cannot move the rounding.
    total += weights[key] * criteria[key];
  }
  const weighted = Math.round(total / 100);
  const capped =
    weighted > ceiling && gaps.some((gap) => gap.kind === 'required');
  return {
    score: capped ? ceiling : weighted,
    capped,
    breakdown: { criteria, weights, contributions, ceiling, capped },
  };
}
