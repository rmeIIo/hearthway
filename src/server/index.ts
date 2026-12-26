import * as http from 'node:http';
import { pathToFileURL } from 'node:url';
import { runMigrations } from '../db/migrate.js';
import { openDatabase } from '../db/open.js';

export function createServer(): http.Server {
  return http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const dataDir = process.env.HEARTHWAY_DATA_DIR ?? 'data';
  try {
    runMigrations(openDatabase(dataDir), dataDir);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`database startup failed: ${reason}`);
    process.exit(1);
  }
  // ponytail: fixed host and port, env config comes with feature/config-and-startup
  createServer().listen(3000, '127.0.0.1');
}
