import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { LEVELS } from '../prefilter/levels.js';

const text = (max: number) => z.string().trim().min(1).max(max);

export const searchProfileSchema = z.strictObject({
  keyword: text(200),
  location: z.string().trim().max(200).nullable().optional(),
  experience_levels: z
    .array(text(30).toLowerCase().pipe(z.enum(LEVELS)))
    .max(10)
    .optional(),
  remote: z.boolean().optional(),
  source_ids: z.array(z.string().trim().min(1)).max(20).optional(),
  enabled: z.boolean().optional(),
});

export type SearchProfileInput = z.infer<typeof searchProfileSchema>;
export type SearchProfilePatch = Partial<SearchProfileInput>;
export type SearchProfile = Required<SearchProfileInput> & { id: number };

export interface FieldError {
  field: string;
  message: string;
}

type Validation<T> =
  { ok: true; value: T } | { ok: false; fields: FieldError[] };

export function validateSearchProfile(
  input: unknown,
  options: { partial: false },
): Validation<SearchProfileInput>;
export function validateSearchProfile(
  input: unknown,
  options: { partial: true },
): Validation<SearchProfilePatch>;
export function validateSearchProfile(
  input: unknown,
  { partial }: { partial: boolean },
): Validation<SearchProfilePatch> {
  const result = (
    partial ? searchProfileSchema.partial() : searchProfileSchema
  ).safeParse(input);
  if (!result.success) {
    const fields = result.error.issues.flatMap((issue) =>
      issue.code === 'unrecognized_keys'
        ? issue.keys.map((key) => ({
            field: key,
            message: `${key}: unknown field`,
          }))
        : [String(issue.path[0] ?? 'body')].map((field) => ({
            field,
            message: `${field}: ${issue.message}`,
          })),
    );
    return { ok: false, fields };
  }
  if (partial && Object.keys(result.data).length === 0) {
    return {
      ok: false,
      fields: [{ field: 'body', message: 'body: no fields to update' }],
    };
  }
  return { ok: true, value: result.data };
}

interface Row {
  id: number;
  keyword: string;
  location: string | null;
  experience_levels: string | null;
  remote: number;
  source_ids: string | null;
  enabled: number;
}

const fromRow = (row: Row): SearchProfile => ({
  id: row.id,
  keyword: row.keyword,
  location: row.location,
  experience_levels: JSON.parse(row.experience_levels ?? '[]'),
  remote: row.remote === 1,
  source_ids: JSON.parse(row.source_ids ?? '[]'),
  enabled: row.enabled === 1,
});

// Column values in the order both statements below list them.
const toColumns = (p: Omit<SearchProfile, 'id'>) => [
  p.keyword,
  p.location || null,
  JSON.stringify(p.experience_levels),
  Number(p.remote),
  JSON.stringify(p.source_ids),
  Number(p.enabled),
];

const select = (db: DatabaseSync, clause: string, ...params: number[]) =>
  db
    .prepare(`SELECT * FROM search_profile ${clause}`)
    .all(...params)
    .map((row) => fromRow(row as unknown as Row));

export const listSearchProfiles = (db: DatabaseSync) =>
  select(db, 'ORDER BY id');

/** The only way collection may read profiles: disabled ones are never returned. */
export const listActiveSearchProfiles = (db: DatabaseSync) =>
  select(db, 'WHERE enabled = 1 ORDER BY id');

export function createSearchProfile(
  db: DatabaseSync,
  input: SearchProfileInput,
): SearchProfile {
  const { lastInsertRowid } = db
    .prepare(
      `INSERT INTO search_profile
        (keyword, location, experience_levels, remote, source_ids, enabled)
        VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      ...toColumns({
        location: null,
        experience_levels: [],
        remote: false,
        source_ids: [],
        enabled: true,
        ...input,
      }),
    );
  return select(db, 'WHERE id = ?', Number(lastInsertRowid))[0]!;
}

export function updateSearchProfile(
  db: DatabaseSync,
  id: number,
  patch: SearchProfilePatch,
): SearchProfile | undefined {
  const [current] = select(db, 'WHERE id = ?', id);
  if (!current) return undefined;
  db.prepare(
    `UPDATE search_profile SET keyword = ?, location = ?,
      experience_levels = ?, remote = ?, source_ids = ?, enabled = ?
      WHERE id = ?`,
  ).run(...toColumns({ ...current, ...patch }), id);
  return select(db, 'WHERE id = ?', id)[0];
}
