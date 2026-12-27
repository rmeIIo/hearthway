import { once } from 'node:events';
import * as http from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { ConfigError, isLoopback, loadConfig } from './config.js';
import { createLogger, type Logger, type Sink } from './logger.js';
import { handleSearchProfiles } from './search-profile-routes.js';
import { serveStatic } from './static.js';

// Built layout: dist/server/index.js, frontend in dist/web.
const defaultWebRoot = fileURLToPath(new URL('../web', import.meta.url));

export function createServer({
  logger,
  db,
  webRoot = defaultWebRoot,
}: { logger?: Logger; db?: DatabaseSync; webRoot?: string } = {}): http.Server {
  const serve = serveStatic(webRoot);
  return http.createServer(async (req, res) => {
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
    if (db && req.url?.startsWith('/api/search-profiles')) {
      try {
        if (await handleSearchProfiles(db, req, res)) return;
      } catch (error) {
        // An unhandled rejection here would take the whole process down.
        logger?.error('http.request_failed', { error: String(error) });
        if (!res.headersSent) res.writeHead(500);
        res.end();
        return;
      }
    }
    if (await serve(req, res)) return;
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

  const { host, port, dataDir } = config;
  const logger = createLogger({ secrets: config.secrets, sink });
  try {
    await mkdir(dataDir, { recursive: true });
  } catch (error) {
    logger.error('data_dir.create_failed', {
      path: dataDir,
      error: String(error),
    });
    process.exitCode = 1;
    return;
  }
  // mkdir succeeds on an existing read-only directory, so check writability too.
  try {
    await access(dataDir, constants.W_OK);
  } catch (error) {
    logger.error('data_dir.not_writable', {
      path: dataDir,
      error: String(error),
    });
    process.exitCode = 1;
    return;
  }
  let db;
  try {
    db = openDatabase(dataDir);
    runMigrations(db, dataDir, undefined, logger.info);
  } catch (error) {
    logger.error('database.startup_failed', { error: String(error) });
    process.exitCode = 1;
    return;
  }
  const server = createServer({ logger, db });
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
