// ponytail: no month/day names nor @daily, add them if a user asks.
export const DEFAULT_SCHEDULE = '0 8,13,18 * * 1-5; 0 12 * * 0,6';

export class CronError extends Error {
  override name = 'CronError';
}

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day of month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'day of week', min: 0, max: 7 },
];

export interface CronSchedule {
  minutes: Set<number>;
  hours: Set<number>;
  days: Set<number>;
  months: Set<number>;
  weekdays: Set<number>;
  // As in Vixie cron: with both day fields restricted, either one matches.
  anyDay: boolean;
}

function parseField(
  text: string,
  { name, min, max }: (typeof FIELDS)[number],
): Set<number> {
  const values = new Set<number>();
  for (const part of text.split(',')) {
    // `*`, `*/n`, `a`, `a-b` or `a-b/n`.
    const match = /^(?:(\*)|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    const [, star, first, last, step] = match ?? [];
    const from = star ? min : Number(first);
    const to = star ? max : Number(last ?? first);
    const by = Number(step ?? 1);
    const stepWithoutRange = step !== undefined && !star && last === undefined;
    if (
      !match ||
      stepWithoutRange ||
      from < min ||
      to > max ||
      from > to ||
      by < 1
    ) {
      throw new CronError(`invalid ${name} field`);
    }
    for (let value = from; value <= to; value += by) values.add(value);
  }
  return values;
}

function parseExpression(text: string): CronSchedule {
  const parts = text.trim().split(/\s+/);
  if (parts.length !== FIELDS.length) {
    throw new CronError('an expression must have 5 fields');
  }
  const [minutes, hours, days, months, weekdays] = parts.map((part, i) =>
    parseField(part, FIELDS[i]!),
  ) as [Set<number>, Set<number>, Set<number>, Set<number>, Set<number>];
  if (weekdays.has(7)) weekdays.add(0);
  return {
    minutes,
    hours,
    days,
    months,
    weekdays,
    anyDay: !parts[2]!.startsWith('*') && !parts[4]!.startsWith('*'),
  };
}

/** Parses one or more 5-field expressions separated by `;`. */
export const parseSchedule = (text: string): CronSchedule[] =>
  text.split(';').map(parseExpression);

/** Matches against the process time zone, to the minute. */
export function scheduleMatches(
  schedules: CronSchedule[],
  date: Date,
): boolean {
  return schedules.some((s) => {
    const day = s.days.has(date.getDate());
    const weekday = s.weekdays.has(date.getDay());
    return (
      s.minutes.has(date.getMinutes()) &&
      s.hours.has(date.getHours()) &&
      s.months.has(date.getMonth() + 1) &&
      (s.anyDay ? day || weekday : day && weekday)
    );
  });
}
