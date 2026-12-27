import { readFile, realpath } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

// Resolves the request path to a real file inside root, or undefined.
async function locate(root: string, url: string): Promise<string | undefined> {
  let rel: string;
  try {
    rel = decodeURIComponent(url.split('?')[0]);
  } catch {
    return undefined;
  }
  if (rel === '/') rel = '/index.html';
  const file = path.resolve(root, `.${rel}`);
  if (!file.startsWith(root + path.sep)) return undefined;
  try {
    // realpath keeps symlinks inside the root from leaking files outside it.
    const real = await realpath(file);
    return real.startsWith((await realpath(root)) + path.sep)
      ? real
      : undefined;
  } catch {
    return undefined;
  }
}

/** GET handler for the web root. Returns false for other methods so the caller can answer. */
export function serveStatic(webRoot: string) {
  const root = path.resolve(webRoot);
  return async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<boolean> => {
    if (req.method !== 'GET') return false;
    const url = req.url ?? '';
    const route = url.split('?')[0];
    // A reload or a typed address asks for a client-side route: send the app.
    const page =
      req.headers.accept?.includes('text/html') &&
      !route.startsWith('/api/') &&
      !path.extname(route);
    const file =
      (await locate(root, url)) ?? (page ? await locate(root, '/') : undefined);
    const body = file && (await readFile(file).catch(() => undefined));
    if (file && body) {
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      });
      res.end(body);
      return true;
    }
    res.writeHead(404);
    res.end();
    return true;
  };
}
