import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parse, stringify } from 'yaml';

const APP_DIR = fileURLToPath(new URL('../umbrel/hearthway/', import.meta.url));

/** Writes the Umbrel community app store repository into `outDir`. */
export function buildStore(outDir) {
  const { id, name } = parse(
    readFileSync(path.join(APP_DIR, 'umbrel-app.yml'), 'utf8'),
  );
  mkdirSync(outDir, { recursive: true });
  // umbreld only lists apps whose id starts with the store id.
  writeFileSync(
    path.join(outDir, 'umbrel-app-store.yml'),
    stringify({ id, name }),
  );
  cpSync(APP_DIR, path.join(outDir, id), { recursive: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outDir = process.argv[2];
  if (!outDir) {
    process.stderr.write('Usage: node scripts/build-umbrel-store.js <dir>\n');
    process.exit(1);
  }
  buildStore(outDir);
}
