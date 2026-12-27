import { describe, expect, it } from 'vitest';
import {
  CronError,
  DEFAULT_SCHEDULE,
  parseSchedule,
  scheduleMatches,
} from './cron.js';

// Local time, like the matcher. January 2026: the 2nd is a Friday.
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 0, day, hour, minute);

const matches = (expression: string, date: Date) =>
  scheduleMatches(parseSchedule(expression), date);

describe('scheduleMatches', () => {
  it.each([
    ['*/15 * * * *', at(2, 9, 45), true],
    ['*/15 * * * *', at(2, 9, 50), false],
    ['5,35 * * * *', at(2, 9, 35), true],
    ['* 9-17 * * *', at(2, 17), true],
    ['* 9-17 * * *', at(2, 18), false],
    ['10-30/10 * * * *', at(2, 9, 30), true],
    ['10-30/10 * * * *', at(2, 9, 40), false],
    ['* * * 2 *', at(2, 9), false],
    ['* * * * 7', at(4, 9), true],
    ['* * * * 0', at(4, 9), true],
    ['0 8,13,18 * * 1-5', at(2, 13), true],
    ['0 8,13,18 * * 1-5', at(2, 9), false],
    // Both day fields restricted: either one is enough.
    ['0 0 15 * 5', at(2, 0), true],
    ['0 0 15 * 5', at(15, 0), true],
    ['0 0 15 * 5', at(3, 0), false],
  ])('%s at %s is %s', (expression, date, expected) => {
    expect(matches(expression, date)).toBe(expected);
  });

  it('runs by default on weekdays at 8, 13, 18 and weekends at 12', () => {
    const hours = (day: number) =>
      Array.from({ length: 24 }, (_, hour) => hour).filter((hour) =>
        matches(DEFAULT_SCHEDULE, at(day, hour)),
      );

    expect(hours(5)).toEqual([8, 13, 18]);
    expect(hours(3)).toEqual([12]);
    expect(hours(4)).toEqual([12]);
  });
});

describe('parseSchedule', () => {
  it.each([
    '',
    '* * * *',
    '* * * * * *',
    '60 * * * *',
    '* 24 * * *',
    '* * 0 * *',
    '* * * 13 *',
    '0 8 * * 8',
    '*/0 * * * *',
    '5/10 * * * *',
    '30-10 * * * *',
    '1,,2 * * * *',
    'a * * * *',
    '0 12 * * *;',
  ])('rejects %j', (text) => {
    expect(() => parseSchedule(text)).toThrow(CronError);
  });
});
