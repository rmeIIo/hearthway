import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import type { Config } from '../server/config.js';
import type { Logger } from '../server/logger.js';
import { disclosureOf, hasConsent } from './privacy.js';

const TIMEOUT_MS = 120_000;

export function llmStatus(
  llm: Config['llm'],
): { configured: true } | { configured: false; hint: string } {
  if (llm.baseUrl && llm.model) return { configured: true };
  return {
    configured: false,
    hint: 'Set LLM_BASE_URL and LLM_MODEL to enable the LLM provider.',
  };
}

export class LlmLimitError extends Error {
  constructor(limit: number) {
    super(`Daily LLM call limit of ${limit} reached`);
    this.name = 'LlmLimitError';
  }
}

export class LlmOutputError extends Error {
  constructor(detail: string) {
    super(`Invalid LLM output: ${detail}`);
    this.name = 'LlmOutputError';
  }
}

export class LlmHttpError extends Error {
  constructor(readonly status: number) {
    super(`LLM provider returned HTTP ${status}`);
    this.name = 'LlmHttpError';
  }
}

/**
 * Carries exactly what would be sent, so the UI can show it. The message stays
 * free of prompts: errors get logged.
 */
export class LlmConsentError extends Error {
  readonly provider: string;
  readonly model: string;
  readonly purpose: string;
  readonly system: string;
  readonly user: string;

  constructor(details: {
    provider: string;
    model: string;
    purpose: string;
    system: string;
    user: string;
  }) {
    super('The privacy notice must be accepted before calling the LLM');
    this.name = 'LlmConsentError';
    this.provider = details.provider;
    this.model = details.model;
    this.purpose = details.purpose;
    this.system = details.system;
    this.user = details.user;
  }
}

export interface LlmClient {
  complete<T>(req: {
    purpose: string;
    system: string;
    user: string;
    schema: z.ZodType<T>;
  }): Promise<T>;
}

// A path segment may be a key the model chose (z.record), so only schema-like
// names and indexes are echoed.
const safePath = (path: PropertyKey[]) =>
  path
    .map((p) =>
      typeof p === 'number' || /^[a-z_]{1,40}$/i.test(String(p))
        ? String(p)
        : '?',
    )
    .join('.');

// Parse errors quote the input, so they are replaced, never rethrown.
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new LlmOutputError('not JSON');
  }
};

export function createLlmClient({
  config,
  secrets,
  db,
  logger,
  fetchImpl = fetch,
  now = () => new Date(),
}: {
  config: Config['llm'];
  secrets: string[];
  db: DatabaseSync;
  logger: Logger;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}): LlmClient | null {
  if (!llmStatus(config).configured) return null;
  const { apiKey, model, dailyCallLimit } = config;
  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const scrub = (text: string) =>
    [apiKey, ...secrets]
      .filter(Boolean)
      .reduce((s, v) => s.replaceAll(v, '[redacted]'), text);

  return {
    async complete({ purpose, system, user, schema }) {
      // First: without consent nothing is sent, recorded or counted.
      if (!hasConsent(db, config)) {
        const { provider } = disclosureOf(config);
        throw new LlmConsentError({ provider, model, purpose, system, user });
      }
      const at = now().toISOString();
      const day = at.slice(0, 10);
      const { n } = db
        .prepare('SELECT COUNT(*) AS n FROM llm_call WHERE day = ?')
        .get(day) as { n: number };
      if (n >= dailyCallLimit) throw new LlmLimitError(dailyCallLimit);
      // Recorded before the request: the provider bills failed calls too.
      db.prepare(
        'INSERT INTO llm_call (day, purpose, at) VALUES (?, ?, ?)',
      ).run(day, purpose, at);

      const startedAt = performance.now();
      let status: number | string = 'network_error';
      let usage: { prompt_tokens?: unknown; completion_tokens?: unknown } = {};
      const count = (v: unknown) => (typeof v === 'number' ? v : undefined);
      try {
        // ponytail: no retry, each one would spend the daily limit; add an
        // opt-in retry if transient provider errors become a real problem.
        let res: Response;
        let text: string;
        try {
          res = await fetchImpl(url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(apiKey && { authorization: `Bearer ${apiKey}` }),
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: system },
                { role: 'user', content: user },
              ],
              temperature: 0,
              response_format: { type: 'json_object' },
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          });
          status = res.status;
          if (!res.ok) {
            await res.body?.cancel();
            throw new LlmHttpError(res.status);
          }
          text = await res.text();
        } catch (error) {
          if (error instanceof LlmHttpError) throw error;
          // fetch errors may quote the URL or headers, which can hold the key.
          status = 'network_error';
          throw new Error(
            `LLM request failed: ${scrub(String((error as Error).name))}`,
          );
        }

        status = 'invalid_output';
        const body = parseJson(text) as {
          choices?: { message?: { content?: unknown } }[];
          usage?: typeof usage;
        } | null;
        usage = body?.usage ?? {};
        const content = body?.choices?.[0]?.message?.content;
        if (typeof content !== 'string') {
          throw new LlmOutputError('no message content');
        }
        const result = schema.safeParse(parseJson(content));
        if (!result.success) {
          throw new LlmOutputError(
            result.error.issues
              .map((i) => `${safePath(i.path) || '(root)'} ${i.code}`)
              .join(', '),
          );
        }
        status = res.status;
        return result.data;
      } finally {
        logger.info('llm.call', {
          purpose,
          model,
          status,
          duration_ms: Math.round(performance.now() - startedAt),
          // Not "*_tokens": the logger redacts any key matching /token/.
          input_count: count(usage.prompt_tokens),
          output_count: count(usage.completion_tokens),
        });
      }
    },
  };
}
