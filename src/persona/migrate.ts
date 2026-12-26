import { cp, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const CURRENT_SCHEMA_VERSION = 1;

/** Upgrades a parsed document from version `from` to `from + 1`. */
export interface Migration {
  from: number;
  up(doc: Record<string, unknown>): Record<string, unknown>;
}

export type FileKind = 'persona' | 'preferences' | 'experience' | 'skills';

export const MIGRATIONS: Record<FileKind, Migration[]> = {
  persona: [],
  preferences: [],
  experience: [],
  skills: [],
};

/** Applies the registered steps in memory. Without a step, the version stays. */
export function migrate(kind: FileKind, doc: Record<string, unknown>) {
  let current = doc;
  for (;;) {
    const from = current.schema_version;
    const step = MIGRATIONS[kind].find((m) => m.from === from);
    if (!step) return current;
    current = { ...step.up(current), schema_version: step.from + 1 };
  }
}

export async function backupPersonaDir(
  personaDir: string,
  backupsDir: string,
  fromVersion: number,
): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = path.join(backupsDir, `persona-${stamp}-v${fromVersion}`);
  // dereference: a symlinked file or directory must be copied, not re-linked.
  await cp(personaDir, target, {
    recursive: true,
    dereference: true,
    errorOnExist: true,
    force: false,
  });
}

export async function writeFileAtomic(
  file: string,
  text: string,
): Promise<void> {
  await writeFile(`${file}.tmp`, text);
  await rename(`${file}.tmp`, file);
}
