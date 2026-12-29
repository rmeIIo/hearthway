import type { PersonaDraft } from '../../../src/persona/draft';
import { fromExperience } from './experiences';
import type { Draft } from './PersonaPage';

/** `base`, suffixed if already in `used`, where it is then added. */
function claim(used: Set<string>, base: string) {
  let value = base;
  for (let n = 2; used.has(value); n++) value = `${base}-${n}`;
  used.add(value);
  return value;
}

/** Adds an assistant draft to the form. Nothing the user typed is replaced. */
export function mergeDraft(form: Draft, draft: PersonaDraft): Draft {
  const contact = { ...form.contact };
  for (const key of Object.keys(contact) as (keyof Draft['contact'])[]) {
    if (!contact[key].trim()) contact[key] = draft.contact[key] ?? '';
  }

  const slugs = new Set(form.experiences.map((e) => e.slug));
  const ids = new Set(
    form.experiences.flatMap((e) =>
      e.bullets.flatMap((b) => [b.id, b.evidenceId ?? b.id]),
    ),
  );
  const renamed = new Map<string, string>(); // draft id -> id in the form
  const experiences = draft.experiences.map((experience) => ({
    ...fromExperience({
      ...experience,
      slug: claim(slugs, experience.slug),
      bullets: experience.bullets.map((bullet) => {
        const id = claim(ids, bullet.id);
        renamed.set(bullet.id, id);
        return { ...bullet, id };
      }),
    }),
    isNew: true,
  }));

  const skillKey = (name: string) => name.trim().toLowerCase();
  const names = new Set(form.skills.map((s) => skillKey(s.name)));
  const skills = draft.skills.flatMap(({ name, level, evidence }) => {
    if (names.has(skillKey(name))) return [];
    names.add(skillKey(name));
    return [
      {
        name,
        level: String(level),
        evidence: evidence.map((id) => renamed.get(id) ?? id),
      },
    ];
  });

  return {
    ...form,
    contact,
    experiences: [...form.experiences, ...experiences],
    skills: [...form.skills, ...skills],
  };
}
