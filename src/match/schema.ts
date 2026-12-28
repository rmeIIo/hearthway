import { z } from 'zod';

const criterion = z.int().min(0).max(100);

export const MatchResultSchema = z.strictObject({
  criteria: z.strictObject({
    required_skills: criterion,
    desired_skills: criterion,
    seniority: criterion,
    domain: criterion,
    location: criterion,
  }),
  gaps: z
    .array(
      z.strictObject({
        requirement: z.string().min(1).max(200),
        kind: z.enum(['required', 'desired', 'other']),
        reason: z.string().max(500),
      }),
    )
    .max(30),
});

export type MatchResult = z.infer<typeof MatchResultSchema>;
