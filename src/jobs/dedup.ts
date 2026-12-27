import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Stage } from '../funnel/stages.js';

export interface JobCandidate {
  url: string;
  title: string;
  company: string;
  location?: string | null;
  sourceId: string;
}

// ponytail: fixed tracking-param list, extend it when a source adds one.
const TRACKING = new Set([
  'fbclid',
  'gclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'trk',
  'trackingid',
  'li_fat_id',
  'gh_src',
]);

export function canonicalUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    const lower = key.toLowerCase();
    if (lower.startsWith('utm_') || TRACKING.has(lower)) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, '') || '/';
  return url.toString();
}

const normalize = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replaceAll('+', ' plus ')
    .replaceAll('#', ' sharp ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export function dedupHash(
  company: string,
  title: string,
  location: string | null | undefined,
): string | null {
  const [c, t, l] = [company, title, location ?? ''].map(normalize);
  if (!c || !t) return null;
  // The version prefix tells a future rule change apart from old hashes.
  return createHash('sha256')
    .update(['v1', c, t, l].join('\u001f'))
    .digest('hex');
}

/** The row `upsertJob` would treat as this job: canonical URL first, then hash. */
export function findJobId(db: DatabaseSync, job: JobCandidate): number | null {
  // ponytail: dedup_hash lookup scans the job table; add a partial index
  // migration when the job count grows.
  const find = (
    column: 'canonical_url' | 'dedup_hash',
    value: string | null,
  ) =>
    value === null
      ? undefined
      : db
          .prepare(`SELECT id FROM job WHERE ${column} = ? ORDER BY id LIMIT 1`)
          .get(value);

  // ponytail: no merge of two existing rows, the URL row wins.
  const hit =
    find('canonical_url', canonicalUrl(job.url)) ??
    find('dedup_hash', dedupHash(job.company, job.title, job.location));
  return hit ? Number(hit.id) : null;
}

/** A job seen again only moves `last_seen`; `now` is an ISO-8601 UTC string. */
export function upsertJob(
  db: DatabaseSync,
  job: JobCandidate,
  now: string,
  // Written on insert only, a job seen again keeps what it has.
  fields: {
    runId?: number;
    searchProfileId?: number;
    description?: string | null;
    lang?: string | null;
    status?: Stage;
  } = {},
): { id: number; created: boolean } {
  const url = canonicalUrl(job.url);
  const hash = dedupHash(job.company, job.title, job.location);
  db.exec('BEGIN IMMEDIATE');
  try {
    const hit = findJobId(db, job);
    let id: number;
    if (hit !== null) {
      id = hit;
      // ponytail: rows stored without a canonical URL stay out of key 1,
      // backfilling it could clash with the UNIQUE constraint.
      db.prepare(
        `UPDATE job SET last_seen = MAX(last_seen, ?),
          dedup_hash = COALESCE(dedup_hash, ?) WHERE id = ?`,
      ).run(now, hash, id);
    } else {
      const { lastInsertRowid } = db
        .prepare(
          `INSERT INTO job (canonical_url, dedup_hash, source_id, title,
            company, location, apply_url, first_seen, last_seen, status,
            run_id, search_profile_id, description, lang)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          url,
          hash,
          job.sourceId,
          job.title,
          job.company,
          job.location ?? null,
          job.url.trim(),
          now,
          now,
          fields.status ?? 'new',
          fields.runId ?? null,
          fields.searchProfileId ?? null,
          fields.description ?? null,
          fields.lang ?? null,
        );
      id = Number(lastInsertRowid);
    }
    db.exec('COMMIT');
    return { id, created: hit === null };
  } catch (error) {
    // SQLite may already have rolled back on its own.
    try {
      db.exec('ROLLBACK');
    } catch {
      // keep the original error
    }
    throw error;
  }
}
