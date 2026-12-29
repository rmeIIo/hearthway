import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import {
  InvalidTransitionError,
  STAGES,
  transition,
  type Stage,
} from '../funnel/stages.js';
import { readJson, reject, send } from './search-profile-routes.js';

const ROUTE = /^\/api\/funnel(?:\/jobs\/(\d+)\/stage)?$/;
export const BOARD = STAGES.filter((stage) => stage !== 'possibly_closed');
const DATED: readonly Stage[] = ['applied', 'interview', 'offer', 'rejected'];

/** The board's jobs, or only the one with this id, each with its history. */
function cards(db: DatabaseSync, id: number | null = null) {
  const jobs = db
    .prepare(
      `SELECT id, title, company, status AS stage FROM job
        WHERE status IN (${BOARD.map(() => '?').join()})
        AND (? IS NULL OR id = ?) ORDER BY id`,
    )
    .all(...BOARD, id, id);
  const events = db
    .prepare(
      `SELECT job_id, from_stage AS "from", to_stage AS "to", at, note
        FROM stage_event WHERE ? IS NULL OR job_id = ? ORDER BY at, id`,
    )
    .all(id, id);
  const history = new Map<unknown, object[]>();
  for (const { job_id, ...event } of events) {
    const list = history.get(job_id);
    if (list) list.push(event);
    else history.set(job_id, [event]);
  }
  return jobs.map((job) => ({ ...job, history: history.get(job.id) ?? [] }));
}

// A date is in the future only once no timezone (up to UTC+14) has reached it.
const latestToday = () =>
  new Date(Date.now() + 14 * 60 * 60 * 1000).toISOString().slice(0, 10);

function isDate(value: string): boolean {
  const time = Date.parse(`${value}T00:00:00.000Z`);
  // The round trip refuses other formats and days such as 02-30.
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

function validate(body: unknown) {
  const { to, note, date } = Object(body) as Record<string, unknown>;
  const fields: { field: string; message: string }[] = [];
  const fail = (field: string, message: string) =>
    fields.push({ field, message: `${field}: ${message}` });

  const stage = BOARD.find((s) => s === to);
  if (!stage) fail('to', `must be one of ${BOARD.join(', ')}`);
  const dated = stage !== undefined && DATED.includes(stage);
  if (note !== undefined && typeof note !== 'string') {
    fail('note', 'must be text');
  }
  const text = typeof note === 'string' ? note.trim() : '';
  if (dated && !text && (note === undefined || typeof note === 'string')) {
    fail('note', 'required');
  }
  let day: string | undefined;
  if (dated) {
    if (typeof date !== 'string' || date.length !== 10 || !isDate(date)) {
      fail('date', 'must be a real date as YYYY-MM-DD');
    } else if (date > latestToday()) {
      fail('date', 'must not be in the future');
    } else day = date;
  }
  return { fields, to: stage, note: text || undefined, date: day };
}

/** Returns false when the request is not one of these routes. */
export async function handleFunnel(
  db: DatabaseSync,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const match = ROUTE.exec(req.url?.split('?')[0] ?? '');
  if (!match) return false;
  const id = match[1] === undefined ? undefined : Number(match[1]);

  if (id === undefined && req.method === 'GET') {
    send(res, 200, { stages: BOARD, jobs: cards(db) });
  } else if (id !== undefined && req.method === 'POST') {
    const body = await readJson(req, res);
    if (!body) return true;
    const { fields, to, note, date } = validate(body.json);
    if (!to || fields.length) {
      reject(res, fields);
      return true;
    }
    if (!db.prepare('SELECT 1 FROM job WHERE id = ?').get(id)) {
      send(res, 404, { error: 'not_found' });
      return true;
    }
    try {
      transition(db, id, to, {
        actor: 'user',
        note,
        now: date ? () => new Date(`${date}T00:00:00.000Z`) : undefined,
      });
    } catch (error) {
      if (!(error instanceof InvalidTransitionError)) throw error;
      const { from } = error;
      send(res, 409, { error: 'invalid_transition', from, to });
      return true;
    }
    send(res, 200, cards(db, id)[0]);
  } else {
    return false;
  }
  return true;
}
