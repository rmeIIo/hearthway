import { once } from 'node:events';
import * as http from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { linkedinConnector } from '../connectors/linkedin/index.js';
import { remotiveConnector } from '../connectors/remotive/index.js';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';
import { createLlmClient, llmStatus } from '../llm/client.js';
import { disclosureOf, hasConsent, recordConsent } from '../llm/privacy.js';
import type { MatchSettings } from '../match/engine.js';
import { createPdfRenderer, type PdfRenderer } from '../resume/pdf.js';
import { parseSchedule } from '../scheduler/cron.js';
import { startScheduler } from '../scheduler/index.js';
import { ConfigError, isLoopback, loadConfig, type Config } from './config.js';
import { handleFunnel } from './funnel-routes.js';
import { handleJobs, JOB_PATH } from './job-list-routes.js';
import { createLogger, type Logger, type Sink } from './logger.js';
import { handleManualJobs } from './manual-job-routes.js';
import { openApiSpec } from './openapi.js';
import { createPersonaApi } from './persona-api.js';
import { createPersonaAssistRoutes } from './persona-assist-routes.js';
import { handleReprocess, REPROCESS_PATH } from './reprocess-routes.js';
import { handleResumePdf, RESUME_PDF_PATH } from './resume-pdf-routes.js';
import { handleResumes, RESUME_ROUTES_PATH } from './resume-routes.js';
import { handleRuns } from './run-routes.js';
import { handleSearchProfiles } from './search-profile-routes.js';
import { serveStatic } from './static.js';

// Built layout: dist/src/server/index.js, frontend in dist/web.
const defaultWebRoot = fileURLToPath(new URL('../../web', import.meta.url));

/** Host header without port and IPv6 brackets, or '' when unreadable. */
function hostname(req: http.IncomingMessage): string {
  const url = `http://${req.headers.host ?? ''}`;
  if (!URL.canParse(url)) return '';
  return new URL(url).hostname.replace(/^\[|\]$/g, '');
}

export function createServer({
  logger,
  db,
  dataDir = 'data',
  behindAuthProxy = false,
  allowedHosts = [],
  webRoot = defaultWebRoot,
  llmConfig = { baseUrl: '', apiKey: '', model: '', dailyCallLimit: 0 },
  llm = llmStatus(llmConfig),
  matchThreshold = 70,
  match,
  personaAiAssistEnabled = true,
  chromiumPath,
  renderer = createPdfRenderer({ executablePath: chromiumPath, logger }),
  runNow,
}: {
  logger?: Logger;
  db?: DatabaseSync;
  dataDir?: string;
  behindAuthProxy?: boolean;
  allowedHosts?: string[];
  webRoot?: string;
  llmConfig?: Config['llm'];
  llm?: ReturnType<typeof llmStatus>;
  matchThreshold?: number;
  match?: MatchSettings;
  personaAiAssistEnabled?: boolean;
  chromiumPath?: string;
  renderer?: PdfRenderer | null;
  runNow?: () => boolean;
} = {}): http.Server {
  const personaApi = createPersonaApi({ dataDir, logger, db });
  const personaAssist = createPersonaAssistRoutes({
    dataDir,
    llm: match?.llm ?? null,
    enabled: personaAiAssistEnabled,
    logger,
  });
  const serve = serveStatic(webRoot);
  // A proxy with no list is trusted to validate the Host itself.
  const checkHost = !behindAuthProxy || allowedHosts.length > 0;
  const allowed = (name: string) =>
    isLoopback(name) || allowedHosts.includes(name);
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
    const path = req.url?.split('?')[0];
    const profilesDb = path?.startsWith('/api/search-profiles')
      ? db
      : undefined;
    const funnelDb = path?.startsWith('/api/funnel') ? db : undefined;
    const manualDb = path?.startsWith('/api/jobs/manual') ? db : undefined;
    const jobsDb =
      path === '/api/jobs' || JOB_PATH.test(path ?? '') ? db : undefined;
    const runsDb = path === '/api/runs' ? db : undefined;
    const reprocessDb = path === REPROCESS_PATH ? db : undefined;
    const resumeDb = RESUME_PDF_PATH.test(path ?? '') ? db : undefined;
    const resumeRoutesDb = RESUME_ROUTES_PATH.test(path ?? '') ? db : undefined;
    // A foreign Host means DNS rebinding: a web page reaching this server
    // under its own domain name.
    const privacy = path === '/api/llm/privacy';
    const persona = path === '/api/persona' || path === '/api/persona/example';
    const draft = path === '/api/persona/draft';
    if (
      (persona ||
        draft ||
        path === '/api/llm/status' ||
        privacy ||
        profilesDb ||
        funnelDb ||
        manualDb ||
        jobsDb ||
        runsDb ||
        resumeDb ||
        reprocessDb ||
        resumeRoutesDb) &&
      checkHost &&
      !allowed(hostname(req))
    ) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (req.method === 'GET' && path === '/api/llm/status') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({ ...llm, personaAssist: personaAiAssistEnabled }),
      );
      return;
    }
    if (privacy && (req.method === 'GET' || req.method === 'POST')) {
      // A cross-site page can POST without a preflight, which would accept the
      // notice unseen. Browsers then send Origin and cannot send JSON.
      if (
        req.method === 'POST' &&
        req.headers.origin !== undefined &&
        req.headers['content-type']?.split(';')[0]?.trim() !==
          'application/json'
      ) {
        res.writeHead(415);
        res.end();
        return;
      }
      if (!db) {
        res.writeHead(503);
        res.end();
        return;
      }
      try {
        if (req.method === 'POST') {
          recordConsent(db, llmConfig);
          res.writeHead(204);
          res.end();
        } else {
          const { provider, model } = disclosureOf(llmConfig);
          const accepted = hasConsent(db, llmConfig);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ accepted, provider, model }));
        }
      } catch (error) {
        logger?.error('http.request_failed', { error: String(error) });
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }
      return;
    }
    // No Host check: the spec holds no secret or personal data.
    if (req.method === 'GET' && path === '/api/openapi.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(openApiSpec));
      return;
    }
    if (persona) {
      void personaApi(req, res);
      return;
    }
    if (draft && (await personaAssist(req, res))) return;
    if (profilesDb) {
      try {
        if (await handleSearchProfiles(profilesDb, req, res)) return;
      } catch (error) {
        // An unhandled rejection here would take the whole process down.
        logger?.error('http.request_failed', { error: String(error) });
        if (!res.headersSent) res.writeHead(500);
        res.end();
        return;
      }
    }
    if (funnelDb) {
      try {
        if (await handleFunnel(funnelDb, req, res)) return;
      } catch (error) {
        logger?.error('http.request_failed', { error: String(error) });
        if (!res.headersSent) res.writeHead(500);
        res.end();
        return;
      }
    }
    if (jobsDb) {
      try {
        if (handleJobs(jobsDb, matchThreshold, req, res)) return;
      } catch (error) {
        logger?.error('http.request_failed', { error: String(error) });
        if (!res.headersSent) res.writeHead(500);
        res.end();
        return;
      }
    }
    if (runsDb) {
      try {
        if (handleRuns(runsDb, req, res, runNow)) return;
      } catch (error) {
        logger?.error('http.request_failed', { error: String(error) });
        if (!res.headersSent) res.writeHead(500);
        res.end();
        return;
      }
    }
    if (reprocessDb) {
      try {
        const handled = await handleReprocess(
          reprocessDb,
          dataDir,
          llmConfig,
          match,
          req,
          res,
        );
        if (handled) return;
      } catch (error) {
        logger?.error('http.request_failed', { error: String(error) });
        if (!res.headersSent) res.writeHead(500);
        res.end();
        return;
      }
    }
    if (resumeDb) {
      try {
        if (await handleResumePdf(resumeDb, dataDir, renderer, req, res))
          return;
      } catch (error) {
        logger?.error('http.request_failed', { error: String(error) });
        if (!res.headersSent) res.writeHead(500);
        res.end();
        return;
      }
    }
    if (resumeRoutesDb) {
      try {
        if (await handleResumes(resumeRoutesDb, dataDir, match, req, res))
          return;
      } catch (error) {
        logger?.error('http.request_failed', { error: String(error) });
        if (!res.headersSent) res.writeHead(500);
        res.end();
        return;
      }
    }
    if (manualDb) {
      try {
        const handled = await handleManualJobs(
          manualDb,
          dataDir,
          req,
          res,
          undefined,
          match,
        );
        if (handled) return;
      } catch (error) {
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

  const { host, port, dataDir, behindAuthProxy, allowedHosts } = config;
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
  const llm = llmStatus(config.llm);
  if (!llm.configured) {
    logger.warn('llm.not_configured', { hint: llm.hint });
  }
  const match: MatchSettings = {
    llm: createLlmClient({
      config: config.llm,
      secrets: config.secrets,
      db,
      logger,
    }),
    model: config.llm.model,
    gapCeiling: config.matchGapCeiling,
  };
  const server = createServer({
    logger,
    db,
    dataDir,
    behindAuthProxy,
    allowedHosts,
    llmConfig: config.llm,
    llm,
    matchThreshold: config.matchThreshold,
    match,
    personaAiAssistEnabled: config.personaAiAssistEnabled,
    chromiumPath: config.chromiumPath,
    // Only called per request, after `scheduler` below exists.
    runNow: () => scheduler.runNow(),
  });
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
  const scheduler = startScheduler({
    db,
    dataDir,
    connectors: [linkedinConnector(), remotiveConnector()],
    sources: config.sources,
    schedules: parseSchedule(config.collectionSchedule),
    logger,
    match,
    digest: { threshold: config.matchThreshold, ...config.notify },
  });
  server.on('close', () => scheduler.stop());
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await start();
}
