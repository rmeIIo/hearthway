import type { DatabaseSync } from 'node:sqlite';
import { backupDataDir } from './backup.js';
import { migrations } from './migrations.js';

export function runMigrations(
  db: DatabaseSync,
  dataDir: string,
  list = migrations,
  log: (message: string) => void = console.log,
): void {
  const current = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  const latest = list.at(-1)?.version ?? 0;
  if (current > latest) {
    throw new Error(
      `database is at version ${current}, newer than this app supports (${latest})`,
    );
  }

  // An empty database (version 0) has nothing to protect.
  if (current > 0 && current < latest) {
    const target = backupDataDir(db, dataDir, current, latest);
    log(`copied data directory to ${target}`);
  }

  for (const { version, name, sql } of list) {
    if (version <= current) continue;
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec('COMMIT');
    } catch (error) {
      // SQLite may already have rolled back on its own.
      try {
        db.exec('ROLLBACK');
      } catch {
        // keep the original error
      }
      throw error;
    }
    log(`applied migration ${version} (${name})`);
  }
}
