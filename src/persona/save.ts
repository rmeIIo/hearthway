import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { stringify } from 'yaml';
import { personaVersion } from './hash.js';
import {
  checkPersona,
  PersonaValidationError,
  splitFrontmatter,
  type PersonaIssue,
} from './load.js';
import { backupPersonaDir, CURRENT_SCHEMA_VERSION } from './migrate.js';
import type { PersonaData } from './schema.js';

export const SLUG = /^[a-z0-9][a-z0-9-]*$/;

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

// The client's schema_version is ignored. A missing document becomes null, so
// that the schema reports it.
const versioned = (doc: unknown) =>
  isObject(doc)
    ? { ...doc, schema_version: CURRENT_SCHEMA_VERSION }
    : (doc ?? null);

const orEmpty =
  <T>(fallback: T) =>
  (error: unknown): T => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  };

/**
 * Replaces the whole persona. Nothing is written unless the bundle is valid.
 * Callers must not run two saves at once.
 */
export async function savePersona(
  personaDir: string,
  bundle: unknown,
): Promise<{ data: PersonaData; personaVersion: string }> {
  const input = isObject(bundle) ? bundle : {};
  const issues: PersonaIssue[] = [];
  const report = (at: string, message: string) => {
    issues.push({ file: 'experiences', path: at, message });
  };

  // Not defaulted to []: a forgotten key would delete every experience.
  if (!Array.isArray(input.experiences)) report('', 'must be an array');
  const slugs = new Set<string>();
  const experiences = (
    Array.isArray(input.experiences) ? (input.experiences as unknown[]) : []
  ).map((item, i) => {
    const { slug, ...doc } = isObject(item) ? item : { slug: undefined };
    let file = `experiences/#${i}`;
    if (typeof slug !== 'string' || !SLUG.test(slug)) {
      report(`${i}.slug`, `must match ${SLUG.source}`);
    } else {
      if (slugs.has(slug)) report(`${i}.slug`, `duplicate slug ${slug}`);
      slugs.add(slug);
      file = `experiences/${slug}.md`;
    }
    return { file, doc: versioned(isObject(item) ? doc : item) };
  });
  // Same order as loadPersona, which the version depends on.
  experiences.sort((a, b) => (a.file < b.file ? -1 : 1));

  const checked = checkPersona({
    persona: versioned(input.persona),
    preferences: versioned(input.preferences),
    skills: versioned(input.skills),
    experiences,
  });
  issues.push(...checked.issues);
  if (issues.length || !checked.data) {
    throw new PersonaValidationError(issues);
  }
  const { data } = checked;

  const existing = await readdir(path.join(personaDir, 'experiences')).catch(
    orEmpty<string[]>([]),
  );
  const removed = existing.filter(
    (name) => name.endsWith('.md') && !slugs.has(name.slice(0, -3)),
  );
  let needsBackup = removed.length > 0;

  const files: [string, string][] = [
    ['persona.yaml', stringify(data.persona)],
    ['preferences.yaml', stringify(data.preferences)],
    ['skills.yaml', stringify(data.skills)],
  ];
  for (const { slug, ...experience } of data.experiences) {
    const file = `experiences/${slug}.md`;
    const source = await readFile(path.join(personaDir, file), 'utf8').catch(
      orEmpty(undefined),
    );
    let body = '';
    if (source !== undefined) {
      try {
        ({ body } = splitFrontmatter(source));
      } catch {
        // Broken fences: the body cannot be told apart, so keep a copy.
        needsBackup = true;
      }
    }
    files.push([file, `---\n${stringify(experience)}---\n${body}`]);
  }

  if (needsBackup) {
    await backupPersonaDir(
      personaDir,
      path.join(path.dirname(personaDir), 'backups'),
      CURRENT_SCHEMA_VERSION,
    );
  }
  await mkdir(path.join(personaDir, 'experiences'), { recursive: true });
  const targets = files.map(([file]) => path.join(personaDir, file));
  try {
    for (const [i, [, text]] of files.entries()) {
      await writeFile(`${targets[i]}.tmp`, text);
    }
    // Before the renames: on a case-insensitive disk `Acme.md` is `acme.md`.
    for (const name of removed) {
      await rm(path.join(personaDir, 'experiences', name));
    }
    for (const target of targets) await rename(`${target}.tmp`, target);
  } finally {
    for (const target of targets) await rm(`${target}.tmp`, { force: true });
  }

  return { data, personaVersion: personaVersion(data) };
}
