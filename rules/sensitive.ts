import type { Issue, Rule } from './types.js';

const fold = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
const digits = (text: string) => text.replace(/\D/g, '');

/** A path may point to a group (`contact`), so every string under it counts. */
const strings = (value: unknown): string[] =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(strings)
      : [];

const appears = (text: string, value: string) => {
  // An empty field would match every text.
  if (!fold(value)) return false;
  const number = digits(value);
  // Phone-like values also match on digits, whatever the punctuation.
  return (
    fold(text).includes(fold(value)) ||
    (number.length >= 7 && digits(text).includes(number))
  );
};

// ponytail: literal match only, so a phone without its country code or a
// reworded address gets through. Normalize per field type if that happens.
export const sensitive: Rule = {
  id: 'sensitive',
  check(draft, persona) {
    return draft.bullets.flatMap((drafted, i) =>
      persona.persona.sensitive_fields.flatMap((field): Issue[] => {
        const value = field
          .split('.')
          .reduce<unknown>(
            (node, key) => (node as Record<string, unknown> | undefined)?.[key],
            persona.persona,
          );
        return strings(value).some((item) => appears(drafted.text, item))
          ? [
              {
                rule: 'sensitive',
                bulletId: drafted.bulletId,
                message: `${field} appears in bullets.${i}.text`,
              },
            ]
          : [];
      }),
    );
  },
};
