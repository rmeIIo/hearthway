import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import * as z from 'zod';
import { disclosureOf } from '../llm/privacy.js';
import type { MatchSettings } from '../match/engine.js';
import {
  EstimateChangedError,
  estimateReprocess,
  ReprocessBusyError,
  reprocessStale,
  staleTargets,
} from '../match/reprocess.js';
import { buildMatchPrompt } from '../match/prompt.js';
import { personaForPrompt } from '../persona/context.js';
import { loadPersona } from '../persona/load.js';
import type { Config } from './config.js';
import { readJson, reject, send } from './search-profile-routes.js';

export const REPROCESS_PATH = '/api/matches/reprocess';

const BodySchema = z.object({ calls: z.int().min(0) });

/** The text the privacy notice shows: the prompt of one of the outdated jobs. */
async function noticeText(db: DatabaseSync, dataDir: string) {
  const targets = staleTargets(db);
  const job = targets.find((t) => t.description?.trim()) ?? targets[0];
  if (!job) return undefined;
  const { data } = await loadPersona(join(dataDir, 'persona'));
  return buildMatchPrompt(personaForPrompt(data), {
    ...job,
    description: job.description ?? '',
  });
}

/** Returns false when the request is not one of these routes. */
export async function handleReprocess(
  db: DatabaseSync,
  dataDir: string,
  llmConfig: Config['llm'],
  match: MatchSettings | undefined,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  if (req.url?.split('?')[0] !== REPROCESS_PATH) return false;
  if (req.method === 'GET') {
    const estimate = estimateReprocess(db, llmConfig);
    const prompt =
      estimate.configured && !estimate.consent
        ? await noticeText(db, dataDir)
        : undefined;
    const { provider, model } = disclosureOf(llmConfig);
    send(res, 200, {
      ...estimate,
      notice: prompt && { provider, model, ...prompt },
    });
    return true;
  }
  if (req.method !== 'POST') return false;
  const llm = match?.llm;
  if (!llm) {
    send(res, 503, { error: 'no_provider' });
    return true;
  }
  // Demands application/json, which a cross-site page cannot send unasked.
  const body = await readJson(req, res);
  if (!body) return true;
  const input = BodySchema.safeParse(body.json);
  if (!input.success) {
    reject(res, [{ field: 'calls', message: 'calls: must be a whole number' }]);
    return true;
  }
  const { calls } = input.data;
  const estimate = estimateReprocess(db, llmConfig);
  if (!estimate.consent) {
    send(res, 409, { error: 'consent_required' });
    return true;
  }
  // A changed count is reported as such, below, rather than as over the limit.
  if (calls === estimate.calls && calls > estimate.remaining) {
    send(res, 422, { error: 'over_limit', remaining: estimate.remaining });
    return true;
  }
  try {
    const { model, gapCeiling } = match;
    const deps = { dataDir, llm, model, gapCeiling };
    send(res, 200, await reprocessStale(db, deps, calls));
  } catch (error) {
    if (error instanceof ReprocessBusyError) {
      send(res, 409, { error: 'busy' });
    } else if (error instanceof EstimateChangedError) {
      send(res, 409, { error: 'estimate_changed' });
    } else {
      throw error;
    }
  }
  return true;
}
