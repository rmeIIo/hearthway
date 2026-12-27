import { expect, test } from 'vitest';
import {
  canTransition,
  InvalidTransitionError,
  STAGES,
  type Stage,
} from './stages.js';

// Every accepted [from, to, actor]; anything not listed must be refused.
const allowed = [
  // Diagram 2.3
  'new triaged system',
  'triaged resume_ready system',
  'resume_ready applied user',
  'applied interview user',
  'interview offer user',
  'new discarded system',
  'new discarded user',
  'triaged discarded user',
  'applied rejected user',
  'interview rejected user',
  'new possibly_closed system',
  'triaged possibly_closed system',
  'possibly_closed triaged system',
  'possibly_closed discarded user',
  // Going back
  'triaged new user',
  'resume_ready triaged user',
  'applied resume_ready user',
  'interview applied user',
  'offer interview user',
  'rejected applied user',
  'rejected interview user',
];

test('accepts exactly the listed transitions, per actor', () => {
  const accepted = STAGES.flatMap((from) =>
    STAGES.flatMap((to) =>
      (['user', 'system'] as const)
        .filter((actor) => canTransition(from, to, actor))
        .map((actor) => `${from} ${to} ${actor}`),
    ),
  );
  expect(accepted.sort()).toEqual([...allowed].sort());
});

test('refuses an unknown stage', () => {
  expect(canTransition('nope' as Stage, 'triaged', 'system')).toBe(false);
  expect(canTransition('new', 'nope' as Stage, 'user')).toBe(false);
});

test('InvalidTransitionError carries from, to and actor', () => {
  expect(
    new InvalidTransitionError('new', 'interview', 'user'),
  ).toMatchObject({ from: 'new', to: 'interview', actor: 'user' });
});
