import type { IncomingMessage, ServerResponse } from 'node:http';
import { access } from 'node:fs/promises';
import path from 'node:path';
import {
  LlmConsentError,
  LlmLimitError,
  LlmOutputError,
  type LlmClient,
} from '../llm/client.js';
import {
  assistPersonaDraft,
  loadPersona,
  PersonaValidationError,
} from '../persona/index.js';
import type { Logger } from './logger.js';
import { readBody } from './persona-api.js';
import { send } from './search-profile-routes.js';

export const MAX_DRAFT_TEXT_CHARS = 20_000;

/** Returns false when the request is not `POST /api/persona/draft`. */
export function createPersonaAssistRoutes({
  dataDir,
  llm,
  enabled,
  logger,
}: {
  dataDir: string;
  llm: LlmClient | null;
  enabled: boolean;
  logger?: Logger;
}) {
  const personaDir = path.join(dataDir, 'persona');

  // Its contact values are masked literally and its ids are not reused.
  // ponytail: outside the persona API queue; queue it if a schema migration
  // here ever races with a save.
  async function currentPersona() {
    try {
      await access(path.join(personaDir, 'persona.yaml'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return undefined;
    }
    return (await loadPersona(personaDir)).data;
  }

  return async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<boolean> => {
    if (req.method !== 'POST') return false;
    if (req.url?.split('?')[0] !== '/api/persona/draft') return false;
    const fail = (status: number, error: string) => {
      send(res, status, { error });
      return true;
    };
    if (!enabled) return fail(404, 'not_found');
    // A cross-site page can send text/plain without a preflight, which would
    // spend LLM calls.
    const type = req.headers['content-type']?.split(';')[0]?.trim();
    if (type?.toLowerCase() !== 'application/json') {
      return fail(415, 'unsupported_media_type');
    }
    if (!llm) return fail(503, 'llm_not_configured');
    try {
      const body = await readBody(req);
      if (body === undefined) return fail(413, 'body_too_large');
      let text: unknown;
      try {
        text = Object(JSON.parse(body)).text;
      } catch {
        // The parser message quotes the body, so it is dropped.
        return fail(400, 'invalid_json');
      }
      if (typeof text !== 'string' || !text.trim()) {
        return fail(400, 'text_required');
      }
      if (text.length > MAX_DRAFT_TEXT_CHARS)
        return fail(413, 'text_too_large');
      const persona = await currentPersona();
      send(res, 200, {
        draft: await assistPersonaDraft({ llm, persona, text }),
      });
    } catch (error) {
      if (error instanceof LlmConsentError) {
        // What the user has to accept: the masked prompt that would be sent.
        const { provider, model, system, user } = error;
        send(res, 409, {
          error: 'privacy_notice_required',
          notice: { provider, model, system, user },
        });
        return true;
      }
      if (error instanceof LlmOutputError) {
        return fail(422, 'llm_output_invalid');
      }
      if (error instanceof LlmLimitError) return fail(429, 'llm_limit_reached');
      if (error instanceof PersonaValidationError) {
        return fail(422, 'invalid_persona');
      }
      // Code or class only: a message could quote the text or the persona.
      const { code, name } = error as NodeJS.ErrnoException;
      logger?.error('persona.draft_failed', { error: code ?? name });
      return fail(500, 'internal_error');
    }
    return true;
  };
}
