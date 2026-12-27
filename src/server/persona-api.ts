import { access } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import {
  loadPersona,
  PersonaValidationError,
  savePersona,
} from '../persona/index.js';
import type { Logger } from './logger.js';

const MAX_BODY_BYTES = 64 * 1024;

type Reply = [status: number, body: unknown];

/** Returns undefined when the body is over the cap. */
async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Drained even when too big: leaving the loop would reset the connection
  // before the client reads the 413.
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) return undefined;
  return Buffer.concat(chunks).toString('utf8');
}

export function createPersonaApi({
  dataDir,
  logger,
}: {
  dataDir: string;
  logger?: Logger;
}) {
  // savePersona and loadPersona put backups next to it, in <dataDir>/backups.
  const personaDir = path.join(dataDir, 'persona');

  // Reads queue too: they may migrate files, and must not see half a write.
  // ponytail: one in-process queue, a second process would need a file lock.
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  };

  async function get(): Promise<Reply> {
    try {
      await access(path.join(personaDir, 'persona.yaml'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return [404, { error: 'no_persona' }];
    }
    const { data, personaVersion } = await loadPersona(personaDir);
    return [200, { data, personaVersion }];
  }

  async function put(req: IncomingMessage): Promise<Reply> {
    const type = req.headers['content-type']?.split(';')[0]?.trim();
    if (type?.toLowerCase() !== 'application/json') {
      return [415, { error: 'unsupported_media_type' }];
    }
    const text = await readBody(req);
    if (text === undefined) return [413, { error: 'body_too_large' }];
    let bundle: unknown;
    try {
      bundle = JSON.parse(text);
    } catch {
      // The parser message quotes the body, so it is dropped.
      return [400, { error: 'invalid_json' }];
    }
    return [200, await exclusive(() => savePersona(personaDir, bundle))];
  }

  async function route(req: IncomingMessage): Promise<Reply> {
    if (req.method === 'GET') return exclusive(get);
    if (req.method === 'PUT') return put(req);
    return [405, { error: 'method_not_allowed' }];
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const [status, body] = await route(req).catch((error: unknown): Reply => {
      if (error instanceof PersonaValidationError) {
        return [422, { error: 'invalid_persona', issues: error.issues }];
      }
      // Code or class only: a message could quote persona or body content.
      const { code, name } = error as NodeJS.ErrnoException;
      logger?.error('persona.request_failed', {
        method: req.method,
        error: code ?? name,
      });
      return [500, { error: 'internal_error' }];
    });
    res.writeHead(status, {
      'content-type': 'application/json',
      ...(status === 405 && { allow: 'GET, PUT' }),
    });
    res.end(JSON.stringify(body));
  };
}
