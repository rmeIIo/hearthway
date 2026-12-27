import { once } from 'node:events';
import * as http from 'node:http';
import { pathToFileURL } from 'node:url';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { ConfigError, isLoopback, loadConfig } from './config.js';
import { createLogger, type Logger, type Sink } from './logger.js';
import { createPersonaApi } from './persona-api.js';

/** Host header without port and IPv6 brackets, or '' when unreadable. */
function hostname(req: http.IncomingMessage): string {
  const url = `http://${req.headers.host ?? ''}`;
  if (!URL.canParse(url)) return '';
  return new URL(url).hostname.replace(/^\[|\]$/g, '');
}

export function createServer({
  logger,
  dataDir = 'data',
  behindAuthProxy = false,
}: {
  logger?: Logger;
  dataDir?: string;
  behindAuthProxy?: boolean;
} = {}): http.Server {
  const personaApi = createPersonaApi({ dataDir, logger });
  return http.createServer((req, res) => {
    const startedAt = performance.now();
    res.on('close', () => {
      // Path only: query string, headers and body may carry secrets.
      logger?.info('http.request', {
        method: req.method,
        path: req.url?.split('?')[0],
        status: res.statusCode,
        duration_ms: Math.round(performance.now() - startedAt),
      });
    });
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    if (req.url?.split('?')[0] === '/api/persona') {
      // Without a proxy, a foreign Host means DNS rebinding: a web page
      // reaching this loopback server under its own domain name.
      if (!behindAuthProxy && !isLoopback(hostname(req))) {
        res.writeHead(403);
        res.end();
        return;
      }
      void personaApi(req, res);
      return;
    }
    res.writeHead(404);
    res.end();
  });
}

export async function start(
  env: NodeJS.ProcessEnv = process.env,
  sink?: Sink,
): Promise<http.Server | undefined> {
  let config;
  try {
    config = loadConfig(env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    // No config, so no secrets to redact: ConfigError never carries values.
    createLogger({ secrets: [], sink }).error('config.invalid', {
      error: error.message,
    });
    process.exitCode = 1;
    return;
  }

  const { host, port } = config;
  const logger = createLogger({ secrets: config.secrets, sink });
  try {
    const { dataDir } = config;
    runMigrations(openDatabase(dataDir), dataDir, undefined, logger.info);
  } catch (error) {
    logger.error('database.startup_failed', { error: String(error) });
    process.exitCode = 1;
    return;
  }
  const { dataDir, behindAuthProxy } = config;
  const server = createServer({ logger, dataDir, behindAuthProxy });
  try {
    server.listen(port, host);
    await once(server, 'listening');
  } catch (error) {
    logger.error('server.listen_failed', { host, port, error: String(error) });
    process.exitCode = 1;
    return;
  }
  logger.info('server.listening', { host, port });
  if (!isLoopback(host)) {
    logger.warn(
      'Listening beyond loopback: Hearthway has no login and relies on the external authenticated proxy.',
      { host },
    );
  }
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await start();
}
