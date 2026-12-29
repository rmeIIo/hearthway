import type { DatabaseSync } from 'node:sqlite';
import type { Logger } from '../server/logger.js';

export interface DigestJob {
  id: number;
  title: string;
  company: string;
  location: string | null;
  score: number;
  url: string;
}

/** Jobs created by this run whose latest fresh match reaches the threshold. */
export function selectDigest(
  db: DatabaseSync,
  runId: number,
  threshold: number,
): DigestJob[] {
  return db
    .prepare(
      `SELECT j.id, j.title, j.company, j.location, m.score,
          j.apply_url AS url
        FROM job j JOIN job_match m ON m.id = (
          SELECT id FROM job_match WHERE job_id = j.id AND stale = 0
            ORDER BY id DESC LIMIT 1)
        WHERE j.run_id = ? AND m.score >= ?
        ORDER BY m.score DESC, j.id`,
    )
    .all(runId, threshold) as unknown as DigestJob[];
}

/** Posts the digest to each configured channel. Never throws on send errors. */
export async function sendDigest(
  jobs: DigestJob[],
  {
    webhookUrl,
    ntfyUrl,
    threshold,
  }: { webhookUrl: string; ntfyUrl: string; threshold: number },
  {
    fetch = globalThis.fetch,
    logger,
    timeoutMs = 15000,
  }: {
    fetch?: typeof globalThis.fetch;
    logger: Logger;
    timeoutMs?: number;
  },
): Promise<void> {
  if (jobs.length === 0) return;

  const post = async (
    channel: string,
    url: string,
    headers: Record<string, string>,
    body: string,
  ) => {
    if (!url) return;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      // An unread body keeps the connection open.
      await res.body?.cancel();
      if (!res.ok) {
        logger.error('digest.failed', { channel, status: res.status });
      }
    } catch (error) {
      // Only the name: fetch error messages can quote the URL.
      const name = error instanceof Error ? error.name : 'Error';
      logger.error('digest.failed', { channel, error: name });
    }
  };

  const text = jobs
    .map(({ score, title, company, location, url }) => {
      const where = location ? ` (${location})` : '';
      return `${score} - ${title}, ${company}${where}\n${url}`;
    })
    .join('\n\n');

  await Promise.all([
    post(
      'webhook',
      webhookUrl,
      { 'Content-Type': 'application/json' },
      JSON.stringify({ threshold, jobs }),
    ),
    post(
      'ntfy',
      ntfyUrl,
      {
        'Content-Type': 'text/plain; charset=utf-8',
        Title: `Hearthway: ${jobs.length} vagas acima de ${threshold}`,
      },
      text,
    ),
  ]);
}
