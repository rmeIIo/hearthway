import { cpSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

// ponytail: no pruning of data/backups, add retention when disk use matters
export function backupDataDir(
  db: DatabaseSync,
  dataDir: string,
  from: number,
  to: number,
): string {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = join(dataDir, 'backups', `pre-v${from}-to-v${to}-${stamp}`);
  mkdirSync(target, { recursive: true });
  // cpSync refuses to copy a directory into itself, even with a filter.
  for (const entry of readdirSync(dataDir)) {
    if (entry === 'backups') continue;
    cpSync(join(dataDir, entry), join(target, entry), { recursive: true });
  }
  return target;
}
