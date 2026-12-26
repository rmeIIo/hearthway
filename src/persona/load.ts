import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'yaml';
import type { z } from 'zod';
import { personaVersion } from './hash.js';
import {
  ExperienceSchema,
  PersonaSchema,
  PreferencesSchema,
  SkillsSchema,
  type PersonaData,
} from './schema.js';

export interface PersonaIssue {
  file: string;
  path: string;
  message: string;
}

export class PersonaValidationError extends Error {
  constructor(readonly issues: PersonaIssue[]) {
    super(
      issues
        .map((i) => [i.file, i.path, i.message].filter(Boolean).join(': '))
        .join('\n'),
    );
    this.name = 'PersonaValidationError';
  }
}

export interface LoadedPersona {
  data: PersonaData;
  personaVersion: string;
  sensitivePaths: string[];
}

const isMissing = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === 'ENOENT';

// Cross-file checks read the unvalidated documents, so they are reported
// together with the schema issues. These two keep that access safe.
const prop = (value: unknown, key: string): unknown =>
  value && typeof value === 'object' && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;
const items = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

function frontmatter(source: string): string {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  const isFence = (line: string) => line.trimEnd() === '---';
  if (!isFence(lines[0])) throw new Error('missing opening --- fence');
  const end = lines.findIndex((line, i) => i > 0 && isFence(line));
  if (end === -1) throw new Error('missing closing --- fence');
  return lines.slice(1, end).join('\n');
}

export async function loadPersona(personaDir: string): Promise<LoadedPersona> {
  const issues: PersonaIssue[] = [];
  const report = (file: string, at: string, message: string) => {
    issues.push({ file, path: at, message });
  };

  /** Returns the parsed document, or undefined after reporting why not. */
  async function read(file: string): Promise<unknown> {
    try {
      const source = await readFile(path.join(personaDir, file), 'utf8');
      return parse(file.endsWith('.md') ? frontmatter(source) : source);
    } catch (error) {
      if (isMissing(error)) report(file, '', 'file not found');
      else report(file, '', (error as Error).message.split('\n')[0]);
      return undefined;
    }
  }

  function validate<T>(file: string, schema: z.ZodType<T>, doc: unknown) {
    if (doc === undefined) return undefined;
    const result = schema.safeParse(doc);
    for (const issue of result.error?.issues ?? []) {
      if (issue.code === 'unrecognized_keys') {
        for (const key of issue.keys) {
          report(file, [...issue.path, key].join('.'), 'unknown field');
        }
      } else {
        report(file, issue.path.join('.'), issue.message);
      }
    }
    return result.data;
  }

  const names = await readdir(path.join(personaDir, 'experiences')).catch(
    (error: unknown) => {
      if (isMissing(error)) return [];
      throw error;
    },
  );
  const experienceFiles = names
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => `experiences/${name}`);

  const personaDoc = await read('persona.yaml');
  const preferencesDoc = await read('preferences.yaml');
  const skillsDoc = await read('skills.yaml');
  const experienceDocs: { file: string; doc: unknown }[] = [];
  for (const file of experienceFiles) {
    experienceDocs.push({ file, doc: await read(file) });
  }

  const persona = validate('persona.yaml', PersonaSchema, personaDoc);
  const preferences = validate(
    'preferences.yaml',
    PreferencesSchema,
    preferencesDoc,
  );
  const skills = validate('skills.yaml', SkillsSchema, skillsDoc);
  const experiences = experienceDocs.flatMap(({ file, doc }) => {
    const experience = validate(file, ExperienceSchema, doc);
    const slug = path.basename(file, '.md');
    return experience ? [{ slug, ...experience }] : [];
  });

  items(prop(personaDoc, 'sensitive_fields')).forEach((field, i) => {
    if (typeof field !== 'string') return;
    if (field.split('.').reduce(prop, personaDoc) === undefined) {
      report(
        'persona.yaml',
        `sensitive_fields.${i}`,
        `${field} is not in the file`,
      );
    }
  });

  const weights = Object.values(PreferencesSchema.shape.weights.keyof().enum)
    .map((key) => prop(prop(preferencesDoc, 'weights'), key))
    .filter((value) => Number.isInteger(value)) as number[];
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (weights.length === 5 && total !== 100) {
    report('preferences.yaml', 'weights', `must sum to 100, got ${total}`);
  }

  const bulletIds = new Set<string>();
  for (const { file, doc } of experienceDocs) {
    items(prop(doc, 'bullets')).forEach((bullet, i) => {
      const id = prop(bullet, 'id');
      if (typeof id !== 'string') return;
      if (bulletIds.has(id)) {
        report(file, `bullets.${i}.id`, `duplicate bullet id ${id}`);
      }
      bulletIds.add(id);
    });
  }

  // An unreadable experience file hides its ids: every evidence would look unknown.
  if (experienceDocs.every(({ doc }) => doc !== undefined)) {
    items(prop(skillsDoc, 'skills')).forEach((skill, i) => {
      items(prop(skill, 'evidence')).forEach((id, n) => {
        if (typeof id === 'string' && !bulletIds.has(id)) {
          report(
            'skills.yaml',
            `skills.${i}.evidence.${n}`,
            `unknown bullet id ${id}`,
          );
        }
      });
    });
  }

  if (issues.length || !persona || !preferences || !skills) {
    throw new PersonaValidationError(issues);
  }
  const data = { persona, preferences, experiences, skills };
  return {
    data,
    personaVersion: personaVersion(data),
    sensitivePaths: persona.sensitive_fields,
  };
}
