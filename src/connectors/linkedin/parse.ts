// Pure parser of the LinkedIn guest search HTML: no I/O.
// ponytail: string and regex scanning, not an HTML parser; it assumes title,
// company and location never nest a tag of their own name. Add a parser
// dependency if the markup outgrows that.
import type { JobCandidate } from '../types.js';

const BASE = 'https://www.linkedin.com';
const BLOCK_MARKERS = ['authwall', 'checkpoint/challenge', 'sign in'];
const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  nbsp: '\u00a0',
};

export function decodeEntities(text: string): string {
  // One pass, so `&amp;lt;` stays `&lt;`.
  return text.replace(
    /&(?:#(\d+)|#[xX]([\da-fA-F]+)|([a-z]+));/g,
    (match, dec?: string, hex?: string, name?: string) => {
      if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : match;
      const code = dec ? Number(dec) : parseInt(hex!, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : match;
    },
  );
}

export function stripTags(text: string): string {
  return decodeEntities(text.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

// Opening tags; a `>` inside a quoted value does not end the tag.
const tags = (html: string) => [
  ...html.matchAll(/<([a-zA-Z][\w-]*)(?:[^>"']|"[^"]*"|'[^']*')*>/g),
];

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(
    tag,
  );
  return match?.[1] ?? match?.[2];
}

const hasClass = (tag: string, token: string) =>
  attribute(tag, 'class')?.split(/\s+/).includes(token) ?? false;

export function splitCards(html: string): string[] {
  return html.split(/(?=<li[\s>]|<\/ul)/).filter(
    (block) =>
      block.startsWith('<li') &&
      // The guest markup puts the class on the `<li>` or on its first child.
      tags(block)
        .slice(0, 2)
        .some(([tag]) => hasClass(tag, 'base-search-card')),
  );
}

export function canonicalJobUrl(href: string): string | null {
  if (!href.trim()) return null;
  let url: URL;
  try {
    url = new URL(href, BASE);
  } catch {
    return null;
  }
  const { protocol, hostname, origin, pathname } = url;
  if (protocol !== 'https:') return null;
  if (hostname !== 'linkedin.com' && !hostname.endsWith('.linkedin.com')) {
    return null;
  }
  return origin + pathname.replace(/\/+$/, '');
}

// Text of the first element carrying the class, or '' when there is none.
function textOf(card: string, token: string): string {
  const open = tags(card).find(([tag]) => hasClass(tag, token));
  if (!open) return '';
  const rest = card.slice(open.index + open[0].length);
  return stripTags(rest.split(`</${open[1]}`)[0]);
}

export function parseSearchPage(html: string): {
  jobs: JobCandidate[];
  dropped: number;
} {
  const jobs = new Map<string, JobCandidate>();
  let dropped = 0;
  for (const card of splitCards(html)) {
    const title = textOf(card, 'base-search-card__title');
    const company = textOf(card, 'base-search-card__subtitle');
    const link = tags(card).find(([tag]) =>
      hasClass(tag, 'base-card__full-link'),
    );
    const href = link && attribute(link[0], 'href');
    const url = canonicalJobUrl(decodeEntities(href ?? ''));
    // LinkedIn masks titles with asterisks for some guest requests.
    if (!title || !company || /^[*\s]+$/.test(title) || !url) {
      dropped++;
    } else if (!jobs.has(url)) {
      jobs.set(url, {
        title,
        company,
        location: textOf(card, 'job-search-card__location') || null,
        apply_url: url,
        description: null,
      });
    }
  }
  const lower = html.toLowerCase();
  if (!jobs.size && !dropped && BLOCK_MARKERS.some((m) => lower.includes(m))) {
    throw new Error('LinkedIn returned a block page');
  }
  return { jobs: [...jobs.values()], dropped };
}
