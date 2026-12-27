// HTML to text, by regex: no I/O.
// ponytail: regex scanning, not an HTML parser; it does not know which elements
// are hidden. Add a parser dependency if extracted pages come out too noisy.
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

export const MAX_TEXT_CHARS = 20_000;

/**
 * The readable text of a page: no scripts, styles or comments, one line.
 * `skip` names more elements to drop with their content.
 */
export function visibleText(html: string, skip: string[] = []): string {
  const hidden = ['script', 'style', ...skip].join('|');
  const content = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    // One pass, so a skipped tag named inside a script does not count.
    .replace(new RegExp(`<(${hidden})\\b[\\s\\S]*?(?:</\\1\\s*>|$)`, 'gi'), ' ')
    // Keeps the words of neighbouring blocks apart.
    .replace(
      /<\/?(?:address|article|br|dd|div|dt|h[1-6]|li|p|section|td|th|title|tr|ul|ol)\b/gi,
      ' $&',
    );
  return stripTags(content).slice(0, MAX_TEXT_CHARS);
}
