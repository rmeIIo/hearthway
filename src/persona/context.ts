import type { PersonaData } from './schema.js';

type DeepPartial<T> = T extends (infer U)[]
  ? DeepPartial<U>[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

export type PromptPersona = DeepPartial<PersonaData>;

// The persona as it may be sent to the LLM (BR-04, NFR-07). Removal is by path
// only: the same value written in another field stays.
export function personaForPrompt(data: PersonaData): PromptPersona {
  const copy: PromptPersona = structuredClone(data);
  // Descending, so splicing an index does not shift the ones still to remove.
  const paths = [...new Set(data.persona.sensitive_fields)].sort((a, b) =>
    b.localeCompare(a, 'en', { numeric: true }),
  );
  for (const path of paths) {
    const keys = path.split('.');
    const last = keys.pop()!;
    const parent = keys.reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      copy.persona,
    );
    if (typeof parent !== 'object' || !parent || !Object.hasOwn(parent, last)) {
      continue;
    }
    if (!Array.isArray(parent)) {
      delete (parent as Record<string, unknown>)[last];
    } else if (/^\d+$/.test(last)) {
      parent.splice(Number(last), 1);
    }
  }
  delete copy.persona?.sensitive_fields;
  return copy;
}
