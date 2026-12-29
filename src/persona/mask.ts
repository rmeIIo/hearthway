import type { Persona } from './schema.js';

type Kind = 'EMAIL' | 'PHONE' | 'DOC' | 'ADDRESS';

const CONTACT_KINDS: Record<keyof Persona['contact'], Kind> = {
  email: 'EMAIL',
  phone: 'PHONE',
  address: 'ADDRESS',
  documents: 'DOC',
};

// Phone separators, including the no-break spaces and the dashes (U+2011, en
// dash, minus) that text pasted from PDF or Word brings.
const SEP = String.raw`\p{Zs}\t.\p{Pd}\u2212`;
const DASH = String.raw`[\p{Pd}\u2212]`;
const phone = (source: string) => new RegExp(source, 'gu');

// ponytail: regex only, so a street without its prefix or a document without
// punctuation or label gets through unless it is already in `contact`.
// Order matters: the more specific formats go first.
const PATTERNS: [Kind, RegExp][] = [
  ['EMAIL', /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu],
  // CNPJ
  ['DOC', /(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g],
  // CPF with punctuation
  ['DOC', /(?<!\d)\d{3}[. ]?\d{3}[. ]?\d{3}[- .]\d{2}(?!\d)/g],
  // RG with punctuation, or any number after the label
  ['DOC', /(?<!\d)\d{1,2}\.\d{3}\.\d{3}-?[\dXx](?!\d)/g],
  ['DOC', /(?<=\bRG\b[ \t:.nº°]*)\d[\d.-]{3,}[\dXx](?!\d)/gi],
  // Bare CPF; 11 digits shaped as area code + 9 are left to the phone rule.
  ['DOC', /(?<!\d)(?!\d\d9\d{8}(?!\d))\d{11}(?!\d)/g],
  // Brazilian, with area code
  [
    'PHONE',
    phone(
      String.raw`(?<![\d+])(?:\+?55[${SEP}]*)?(?:\(0?\d{2}\)|\d{2})[${SEP}]*(?:9[${SEP}]?)?\d{4}[${SEP}]?\d{4}(?!\d)`,
    ),
  ],
  // Other international numbers
  ['PHONE', phone(String.raw`\+\d(?:[${SEP}()]*\d){6,14}(?!\d)`)],
  // Without area code; a year range such as 2019-2021 is not a phone.
  [
    'PHONE',
    phone(
      String.raw`(?<!\d)(?:9[${SEP}]?\d{4}[${SEP}]?\d{4}|(?!(?:19|20)\d\d)\d{4}${DASH}\d{4})(?!\d)`,
    ),
  ],
  [
    'ADDRESS',
    /(?<=^[ \t]*(?:[-•*][ \t]*)?(?:Endereço:[ \t]*)?)(?:(?:Rua|Avenida|Travessa|Alameda)\b|R\.|Av\.)(?:(?!\[\[)[^,\r\n])*(?!\[\[)[^,\s|;\p{Pd}]/gimu,
  ],
];

const MARKER = /\[\[[A-Z]+_\d+\]\]/g;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes every marker, for text that must not hold personal data. */
export const stripMarkers = (text: string) =>
  text
    .replace(MARKER, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

/** The marker map stays in this closure: it is never stored or logged. */
export function maskText(text: string, contact: Persona['contact'] = {}) {
  const values = new Map<string, string>(); // marker -> original
  const markers = new Map<string, string>(); // lowercased original -> marker
  const counts: Partial<Record<Kind, number>> = {};
  let masked = text;

  const replace = (kind: Kind, pattern: RegExp) => {
    masked = masked.replace(pattern, (value) => {
      const key = value.toLowerCase();
      let marker = markers.get(key);
      if (!marker) {
        counts[kind] = (counts[kind] ?? 0) + 1;
        marker = `[[${kind}_${counts[kind]}]]`;
        markers.set(key, marker);
        values.set(marker, value);
      }
      return marker;
    });
  };

  // Known values first, longest first, so that no pattern splits one.
  Object.entries(CONTACT_KINDS)
    .map(([field, kind]) => ({
      kind,
      value: contact[field as keyof typeof CONTACT_KINDS]?.trim() ?? '',
    }))
    // A shorter value would match all over the text.
    .filter(({ value }) => value.length >= 3)
    .sort((a, b) => b.value.length - a.value.length)
    .forEach(({ kind, value }) =>
      replace(kind, new RegExp(escape(value), 'gi')),
    );
  for (const [kind, pattern] of PATTERNS) replace(kind, pattern);

  return {
    masked,
    /** Puts the originals back; a marker the model made up is removed. */
    restore: (output: string) =>
      output.replace(MARKER, (marker) => values.get(marker) ?? ''),
  };
}
