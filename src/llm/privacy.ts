import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Config } from '../server/config.js';

/** What the user consents to: where the data goes, without credentials or query. */
export function disclosureOf({ baseUrl, model }: Config['llm']) {
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : null;
  const provider = url
    ? `${url.origin}${url.pathname.replace(/\/+$/, '')}`
    : '';
  const hash = createHash('sha256')
    .update(JSON.stringify([provider, model]))
    .digest('hex');
  return { provider, model, hash };
}

export function hasConsent(db: DatabaseSync, config: Config['llm']): boolean {
  const row = db
    .prepare('SELECT disclosure_hash FROM privacy_consent WHERE id = 1')
    .get();
  return row?.disclosure_hash === disclosureOf(config).hash;
}

export function recordConsent(
  db: DatabaseSync,
  config: Config['llm'],
  now: Date = new Date(),
): void {
  db.prepare(
    'INSERT OR REPLACE INTO privacy_consent (id, disclosure_hash, accepted_at) VALUES (1, ?, ?)',
  ).run(disclosureOf(config).hash, now.toISOString());
}
