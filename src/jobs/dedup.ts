import { createHash } from 'node:crypto';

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
