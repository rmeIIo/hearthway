import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import * as z from 'zod';
import { MAX_TEXT_CHARS, stripTags, visibleText } from '../connectors/html.js';
import { createHttpContext } from '../connectors/http.js';
import type { ConnectorContext } from '../connectors/types.js';
import { createManualJob } from '../jobs/manual.js';
import { matchJob, type MatchSettings } from '../match/engine.js';
import { PersonaValidationError } from '../persona/load.js';
import { readJson, reject, send } from './search-profile-routes.js';

const ROUTE = /^\/api\/jobs\/manual(\/extract)?$/;
// Room for MAX_TEXT_CHARS of description, escaped as JSON.
const MAX_BODY_BYTES = 128 * 1024;

// ponytail: private addresses are not blocked, the server is local and the user
// is the only caller. Block them before exposing it to anyone else.
const httpUrl = z.url({
  protocol: /^https?$/,
  error: 'must be an http or https URL',
});
const required = z.string('required').trim().min(1, 'required');

export const ExtractSchema = z.object({ url: httpUrl });
export const JobSchema = z
  .object({
    apply_url: z.union([z.literal(''), httpUrl]).nullish(),
    title: required,
    company: required,
    location: z.string().trim().nullish(),
    description: z.string().trim().max(MAX_TEXT_CHARS).nullish(),
  })
  .refine((job) => job.apply_url || job.description, {
    path: ['description'],
    message: 'a URL or the job text is required',
  });

const rejectIssues = (res: ServerResponse, { issues }: z.ZodError) =>
  reject(
    res,
    issues.map(({ path, message }) => {
      const field = path.join('.') || 'body';
      return { field, message: `${field}: ${message}` };
    }),
  );

/** Returns false when the request is not one of these routes. */
export async function handleManualJobs(
  db: DatabaseSync,
  dataDir: string,
  req: IncomingMessage,
  res: ServerResponse,
  fetchText: ConnectorContext['fetchText'] = createHttpContext({
    sourceId: 'manual',
  }).fetchText,
  settings?: MatchSettings,
): Promise<boolean> {
  const match = ROUTE.exec(req.url?.split('?')[0] ?? '');
  if (!match || req.method !== 'POST') return false;
  const body = await readJson(req, res, MAX_BODY_BYTES);
  if (!body) return true;

  if (match[1]) {
    const input = ExtractSchema.safeParse(body.json);
    if (!input.success) {
      rejectIssues(res, input.error);
      return true;
    }
    const { url } = input.data;
    // A blocked, unreachable or script-only page all end the same way.
    const html = await fetchText(url).catch(() => '');
    const text = visibleText(html);
    // A script-only page still has a title and a noscript notice.
    if (!visibleText(html, ['title', 'noscript'])) {
      send(res, 422, {
        error: 'unreadable_page',
        message: 'Could not read the page. Paste the job text instead.',
      });
      return true;
    }
    const title = /<title\b[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];
    // A plain text answer has no <title>: its first line is the guess.
    const guess = stripTags(title ?? html.trim().split('\n')[0]!);
    send(res, 200, {
      apply_url: url,
      text,
      title_guess: guess.slice(0, 200),
    });
    return true;
  }

  const input = JobSchema.safeParse(body.json);
  if (!input.success) {
    rejectIssues(res, input.error);
    return true;
  }
  const { apply_url, title, company, location, description } = input.data;
  try {
    const result = await createManualJob(db, {
      dataDir,
      now: new Date().toISOString(),
      job: {
        url: apply_url ?? '',
        title,
        company,
        location: location || null,
      },
      description: description || null,
    });
    let matchError: string | undefined;
    if (settings && result.created && !result.discard_reason) {
      // The job is saved: a scoring failure must not fail the request.
      try {
        await matchJob(db, result.id, { ...settings, dataDir });
      } catch (error) {
        matchError = error instanceof Error ? error.message : String(error);
      }
    }
    send(res, result.created ? 201 : 200, {
      ...result,
      match_error: matchError,
    });
  } catch (error) {
    if (!(error instanceof PersonaValidationError)) throw error;
    send(res, 409, {
      error: 'persona_invalid',
      message: 'Save a valid persona before adding jobs.',
    });
  }
  return true;
}
