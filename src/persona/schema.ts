import { z } from 'zod';

// Objects are strict so that a mistyped field is reported, not silently dropped.
const version = z.literal(1);
const text = z.string();
const list = z.array(text);
const lang = z.enum(['pt', 'en']);
const byLang = z
  .strictObject({ pt: text.optional(), en: text.optional() })
  .refine((map) => Object.keys(map).length > 0, 'needs at least one of pt, en');

export const PersonaSchema = z.strictObject({
  schema_version: version,
  identity: z.strictObject({ name: text.min(1), headline: text }),
  contact: z.strictObject({
    email: text.optional(),
    phone: text.optional(),
    address: text.optional(),
    documents: text.optional(),
  }),
  links: z.array(z.strictObject({ label: text, url: text })),
  languages: z.array(lang).min(1),
  target: z.strictObject({ role: text.min(1), level: text.min(1) }),
  sensitive_fields: list,
});

const weight = z.int().min(0);

export const PreferencesSchema = z.strictObject({
  schema_version: version,
  location: text,
  remote: z.enum(['yes', 'no', 'any']),
  level: list,
  blocklist: list,
  allowlist: list,
  weights: z.strictObject({
    required_skills: weight,
    desired_skills: weight,
    seniority: weight,
    domain: weight,
    location: weight,
  }),
});

const month = /^\d{4}-(0[1-9]|1[0-2])$/;

const BulletSchema = z.strictObject({
  id: text.min(1),
  tags: list,
  text: byLang,
  metric: z.union([z.number(), z.literal('PENDING')], {
    error: 'must be a number or PENDING',
  }),
  origin: z.enum(['user', 'ai']),
  confirmed: z.boolean(),
  approximate: z.boolean().optional(),
});

export const ExperienceSchema = z.strictObject({
  schema_version: version,
  company: text,
  role: byLang,
  period: z.strictObject({
    start: text.regex(month, 'must be YYYY-MM'),
    end: z.union([text.regex(month), z.literal('present')], {
      error: 'must be YYYY-MM or present',
    }),
  }),
  bullets: z.array(BulletSchema),
});

export const SkillsSchema = z.strictObject({
  schema_version: version,
  skills: z.array(
    z.strictObject({
      name: text,
      level: z.int().min(1).max(5),
      evidence: list,
    }),
  ),
});

export type Persona = z.infer<typeof PersonaSchema>;
export type Preferences = z.infer<typeof PreferencesSchema>;
export type Experience = z.infer<typeof ExperienceSchema> & { slug: string };
export type Skills = z.infer<typeof SkillsSchema>;

export interface PersonaData {
  persona: Persona;
  preferences: Preferences;
  experiences: Experience[];
  skills: Skills;
}
