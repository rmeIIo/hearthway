import { describe, expect, test } from 'vitest';
import { MatchResultSchema, type MatchResult } from './schema.js';
import { finalScore } from './score.js';

const weights = {
  required_skills: 40,
  desired_skills: 20,
  seniority: 20,
  domain: 10,
  location: 10,
};
const criteria = {
  required_skills: 90,
  desired_skills: 50,
  seniority: 100,
  domain: 0,
  location: 100,
};
const gap = (kind: MatchResult['gaps'][number]['kind']) => ({
  requirement: 'Kubernetes',
  kind,
  reason: 'no evidence',
});
const score = (changes: Partial<Parameters<typeof finalScore>[0]> = {}) =>
  finalScore({ weights, criteria, gaps: [], ceiling: 70, ...changes });

describe('finalScore', () => {
  test('is the weighted sum of the criteria', () => {
    expect(score()).toMatchObject({ score: 76, capped: false });
    expect(score().breakdown).toEqual({
      criteria,
      weights,
      contributions: {
        required_skills: 36,
        desired_skills: 10,
        seniority: 20,
        domain: 0,
        location: 10,
      },
      ceiling: 70,
      capped: false,
    });
  });

  test('follows another weight set', () => {
    const other = {
      required_skills: 10,
      desired_skills: 10,
      seniority: 10,
      domain: 60,
      location: 10,
    };
    expect(score({ weights: other }).score).toBe(34);
  });

  test('caps the score on a required gap', () => {
    const result = score({ gaps: [gap('desired'), gap('required')] });
    expect(result).toMatchObject({ score: 70, capped: true });
    expect(result.breakdown.capped).toBe(true);
  });

  test('does not cap on desired or other gaps', () => {
    expect(score({ gaps: [gap('desired'), gap('other')] })).toMatchObject({
      score: 76,
      capped: false,
    });
  });

  test('never raises a low score', () => {
    expect(score({ gaps: [gap('required')], ceiling: 90 })).toMatchObject({
      score: 76,
      capped: false,
    });
  });

  test('rounds to an integer', () => {
    // 36 + 10.2 + 20 + 0 + 10 = 76.2, then 36 + 10.6 + 20 + 0 + 10 = 76.6
    expect(score({ criteria: { ...criteria, desired_skills: 51 } }).score).toBe(
      76,
    );
    expect(score({ criteria: { ...criteria, desired_skills: 53 } }).score).toBe(
      77,
    );
  });
});

describe('MatchResultSchema', () => {
  const valid = { criteria, gaps: [gap('required')] };
  const accepts = (value: unknown) =>
    MatchResultSchema.safeParse(value).success;

  test('accepts a valid output', () => {
    expect(accepts(valid)).toBe(true);
    expect(accepts({ criteria, gaps: [] })).toBe(true);
  });

  test.each([
    { ...valid, criteria: { ...criteria, domain: 101 } },
    { ...valid, criteria: { ...criteria, domain: 0.5 } },
    { ...valid, gaps: [{ ...gap('other'), kind: 'nice' }] },
    { ...valid, gaps: Array(31).fill(gap('other')) },
    { ...valid, score: 100 },
  ])('rejects %#', (value) => {
    expect(accepts(value)).toBe(false);
  });
});
