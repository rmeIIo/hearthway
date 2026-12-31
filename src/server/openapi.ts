import { z } from 'zod';
import { STAGES } from '../funnel/stages.js';
import { MAX_TEXT_CHARS as MAX_JOB_TEXT_CHARS } from '../connectors/html.js';
import { MatchResultSchema } from '../match/schema.js';
import { SLUG } from '../persona/save.js';
import {
  ExperienceSchema,
  PersonaSchema,
  PreferencesSchema,
  SkillsSchema,
} from '../persona/schema.js';
import { searchProfileSchema } from '../search-profiles/store.js';
import { BOARD } from './funnel-routes.js';
import { ExtractSchema, JobSchema } from './manual-job-routes.js';
import { MAX_DRAFT_TEXT_CHARS } from './persona-assist-routes.js';

type Json = Record<string, unknown>;

/** 'input' is what a client sends, 'output' what the server holds. */
function fromZod(schema: z.ZodType, io: 'input' | 'output' = 'output'): Json {
  const json: Json = { ...z.toJSONSchema(schema, { io }) };
  delete json.$schema;
  return json;
}

const string = { type: 'string' };
const integer = { type: 'integer' };
const boolean = { type: 'boolean' };
const nullable = (type: string) => ({ type: [type, 'null'] });
const array = (items: Json) => ({ type: 'array', items });
const object = (properties: Json, optional: string[] = []) => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter((key) => !optional.includes(key)),
});
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const json = (description: string, schema: Json) => ({
  description,
  content: { 'application/json': { schema } },
});
const body = (schema: Json) => ({
  required: true,
  content: { 'application/json': { schema } },
});
/** An `{ error }` body with one of these codes. */
const error = (...codes: string[]) =>
  json(
    codes.join(' or '),
    object({ error: { type: 'string', enum: codes } }, []),
  );
const invalid = (description = 'Invalid input') =>
  json(description, ref('ValidationError'));

const forbidden = {
  description: 'Host header not allowed (DNS rebinding guard), empty body',
};
const failed = { description: 'Unexpected failure, empty body' };
const badType = error('unsupported_media_type');
/** Sent by the routes that check the Host. */
const guarded = { '403': forbidden, '500': failed };
const jsonBodyErrors = {
  '413': invalid('Body over the size limit'),
  '415': badType,
};

const idParameter = {
  name: 'id',
  in: 'path',
  required: true,
  schema: { type: 'integer', minimum: 0 },
};
const query = (name: string, schema: Json, description: string) => ({
  name,
  in: 'query',
  required: false,
  schema,
  description,
});

const slug = z.string().regex(SLUG);
const version = { schema_version: true } as const;
const savedExperience = ExperienceSchema.extend({ slug });

const persona = {
  Persona: fromZod(PersonaSchema),
  Preferences: fromZod(PreferencesSchema),
  Experience: fromZod(savedExperience),
  Skills: fromZod(SkillsSchema),
  // The server sets schema_version, so a client may leave it out.
  PersonaInput: fromZod(PersonaSchema.partial(version), 'input'),
  PreferencesInput: fromZod(PreferencesSchema.partial(version), 'input'),
  ExperienceInput: fromZod(savedExperience.partial(version), 'input'),
  SkillsInput: fromZod(SkillsSchema.partial(version), 'input'),
};

const profileInput = fromZod(searchProfileSchema);
const profilePatch = fromZod(searchProfileSchema.partial());

const schemas: Record<string, Json> = {
  ...persona,
  PersonaBundle: object({
    persona: ref('PersonaInput'),
    preferences: ref('PreferencesInput'),
    experiences: array(ref('ExperienceInput')),
    skills: ref('SkillsInput'),
  }),
  SavedPersona: object({
    data: object({
      persona: ref('Persona'),
      preferences: ref('Preferences'),
      experiences: array(ref('Experience')),
      skills: ref('Skills'),
    }),
    personaVersion: string,
  }),
  PersonaError: object(
    {
      error: { type: 'string', enum: ['invalid_persona'] },
      issues: array(object({ file: string, path: string, message: string })),
    },
    ['issues'],
  ),
  PersonaDraft: object({
    contact: fromZod(PersonaSchema.shape.contact),
    experiences: array(fromZod(savedExperience.omit({ schema_version: true }))),
    skills: fromZod(SkillsSchema.shape.skills),
  }),
  ValidationError: object({
    error: { type: 'string', enum: ['validation'] },
    fields: array(object({ field: string, message: string })),
  }),
  SearchProfileInput: profileInput,
  SearchProfilePatch: { ...profilePatch, minProperties: 1 },
  SearchProfile: object({
    id: integer,
    keyword: string,
    location: nullable('string'),
    experience_levels: array(string),
    remote: boolean,
    source_ids: array(string),
    enabled: boolean,
  }),
  FunnelJob: object({
    id: integer,
    title: string,
    company: nullable('string'),
    stage: { type: 'string', enum: BOARD },
    history: array(
      object({
        from: { type: 'string', enum: STAGES },
        to: { type: 'string', enum: STAGES },
        at: { type: 'string', format: 'date-time' },
        note: nullable('string'),
      }),
    ),
  }),
  StageMove: {
    ...object(
      {
        to: { type: 'string', enum: BOARD },
        note: string,
        date: { type: 'string', format: 'date' },
      },
      ['note', 'date'],
    ),
    description:
      'note and date (not in the future) are required when moving to applied, interview, offer or rejected.',
  },
  JobSummary: object({
    id: integer,
    title: string,
    company: nullable('string'),
    location: nullable('string'),
    stage: { type: 'string', enum: STAGES },
    source_id: nullable('string'),
    score: nullable('integer'),
    discard_reason: nullable('string'),
    first_seen: nullable('string'),
  }),
  Job: object({
    id: integer,
    title: string,
    company: nullable('string'),
    location: nullable('string'),
    stage: { type: 'string', enum: STAGES },
    source_id: nullable('string'),
    description: nullable('string'),
    apply_url: nullable('string'),
    discard_reason: nullable('string'),
    first_seen: nullable('string'),
  }),
  Match: object({
    score: integer,
    breakdown: object({
      criteria: fromZod(MatchResultSchema.shape.criteria),
      weights: fromZod(PreferencesSchema.shape.weights),
      contributions: {
        type: 'object',
        additionalProperties: { type: 'number' },
      },
      ceiling: integer,
      capped: boolean,
    }),
    gaps: fromZod(MatchResultSchema.shape.gaps),
    model: string,
    created_at: { type: 'string', format: 'date-time' },
  }),
  ManualJobUrl: fromZod(ExtractSchema, 'input'),
  ManualJob: {
    ...fromZod(JobSchema, 'input'),
    description: `A non-empty apply_url or description is required. The description is limited to ${MAX_JOB_TEXT_CHARS} characters.`,
  },
  ManualJobResult: object(
    {
      id: integer,
      created: boolean,
      discard_reason: nullable('string'),
      match_error: string,
    },
    ['match_error'],
  ),
  SourceSummary: object(
    {
      profile_id: integer,
      source_id: string,
      status: { type: 'string', enum: ['ok', 'failed'] },
      attempts: integer,
      found: integer,
      new: integer,
      duplicates: integer,
      discarded: integer,
      approved: integer,
      matched: integer,
      skipped: {
        type: 'string',
        enum: ['min-interval', 'daily-limit', 'run-limit', 'blocked'],
      },
      skippedProfiles: integer,
      error: string,
    },
    ['matched', 'skipped', 'skippedProfiles', 'error'],
  ),
  Run: object(
    {
      id: integer,
      trigger: string,
      started_at: string,
      finished_at: nullable('string'),
      interrupted: boolean,
      error: nullable('string'),
      sources: array(ref('SourceSummary')),
    },
    ['interrupted'],
  ),
};

const paths = {
  '/health': {
    get: {
      summary: 'Liveness check',
      responses: {
        '200': json('Alive', object({ status: string })),
      },
    },
  },
  '/api/openapi.json': {
    get: {
      summary: 'This specification',
      responses: { '200': json('OpenAPI 3.1 document', { type: 'object' }) },
    },
  },
  '/api/llm/status': {
    get: {
      summary: 'Whether an LLM provider is configured',
      responses: {
        '200': json(
          'Status',
          object({ configured: boolean, hint: string }, ['hint']),
        ),
        '403': forbidden,
      },
    },
  },
  '/api/llm/privacy': {
    get: {
      summary: 'Privacy consent and what it covers',
      responses: {
        '200': json(
          'Disclosure',
          object({ accepted: boolean, provider: string, model: string }),
        ),
        ...guarded,
        '503': { description: 'No database, empty body' },
      },
    },
    post: {
      summary: 'Accept the privacy notice for the configured provider',
      description:
        'No body. A request with an Origin header must declare application/json.',
      responses: {
        '204': { description: 'Accepted' },
        ...guarded,
        '415': { description: 'Cross-site form request, empty body' },
        '503': { description: 'No database, empty body' },
      },
    },
  },
  '/api/persona': {
    get: {
      summary: 'Read the persona',
      responses: {
        '200': json('Persona', ref('SavedPersona')),
        '403': forbidden,
        '404': error('no_persona'),
        '422': json('Stored files are invalid', ref('PersonaError')),
        '500': error('internal_error'),
      },
    },
    put: {
      summary: 'Replace the whole persona',
      requestBody: body(ref('PersonaBundle')),
      responses: {
        '200': json('Saved persona', ref('SavedPersona')),
        '400': error('invalid_json'),
        '403': forbidden,
        '413': error('body_too_large'),
        '415': badType,
        '422': json('Invalid persona', ref('PersonaError')),
        '500': error('internal_error'),
      },
    },
  },
  '/api/persona/example': {
    get: {
      summary: 'Read the fictional example persona',
      responses: {
        '200': json('Persona', ref('SavedPersona')),
        '403': forbidden,
        '422': json('Invalid persona', ref('PersonaError')),
        '500': error('internal_error'),
      },
    },
  },
  '/api/persona/draft': {
    post: {
      summary: 'Draft persona entries from free text with the LLM',
      description: 'Nothing is stored.',
      requestBody: body(
        object({
          text: {
            type: 'string',
            minLength: 1,
            maxLength: MAX_DRAFT_TEXT_CHARS,
          },
        }),
      ),
      responses: {
        '200': json('Draft', object({ draft: ref('PersonaDraft') })),
        '400': error('invalid_json', 'text_required'),
        '403': forbidden,
        '404': error('not_found'),
        '409': error('privacy_notice_required'),
        '413': error('body_too_large', 'text_too_large'),
        '415': badType,
        '422': error('llm_output_invalid', 'invalid_persona'),
        '429': error('llm_limit_reached'),
        '500': error('internal_error'),
        '503': error('llm_not_configured'),
      },
    },
  },
  '/api/search-profiles': {
    get: {
      summary: 'List search profiles',
      responses: {
        '200': json('Profiles', array(ref('SearchProfile'))),
        ...guarded,
      },
    },
    post: {
      summary: 'Create a search profile',
      requestBody: body(ref('SearchProfileInput')),
      responses: {
        '201': json('Created', ref('SearchProfile')),
        '400': invalid(),
        ...guarded,
        ...jsonBodyErrors,
      },
    },
  },
  '/api/search-profiles/{id}': {
    patch: {
      summary: 'Update a search profile',
      parameters: [idParameter],
      requestBody: body(ref('SearchProfilePatch')),
      responses: {
        '200': json('Updated', ref('SearchProfile')),
        '400': invalid(),
        ...guarded,
        '404': error('not_found'),
        ...jsonBodyErrors,
      },
    },
  },
  '/api/funnel': {
    get: {
      summary: 'Funnel board with the history of each job',
      responses: {
        '200': json(
          'Board',
          object({
            stages: array({ type: 'string', enum: BOARD }),
            jobs: array(ref('FunnelJob')),
          }),
        ),
        ...guarded,
      },
    },
  },
  '/api/funnel/jobs/{id}/stage': {
    post: {
      summary: 'Move a job to another stage',
      parameters: [idParameter],
      requestBody: body(ref('StageMove')),
      responses: {
        '200': json('Moved job', ref('FunnelJob')),
        '400': invalid(),
        ...guarded,
        '404': error('not_found'),
        '409': json(
          'Transition not allowed',
          object({
            error: { type: 'string', enum: ['invalid_transition'] },
            from: { type: 'string', enum: STAGES },
            to: { type: 'string', enum: BOARD },
          }),
        ),
        ...jsonBodyErrors,
      },
    },
  },
  '/api/jobs': {
    get: {
      summary: 'List jobs, best match first',
      parameters: [
        query(
          'stage',
          { type: 'string', enum: STAGES },
          'Without it, possibly_closed jobs are left out.',
        ),
        query('source', string, 'Id of an existing source.'),
      ],
      responses: {
        '200': json(
          'Jobs',
          object({
            stages: array({ type: 'string', enum: STAGES }),
            sources: array(
              object({
                id: string,
                kind: nullable('string'),
                enabled: { type: 'integer', enum: [0, 1] },
              }),
            ),
            threshold: integer,
            jobs: array(ref('JobSummary')),
          }),
        ),
        '400': invalid('Unknown stage or source'),
        ...guarded,
      },
    },
  },
  '/api/jobs/{id}': {
    get: {
      summary: 'Read a job and its current match',
      parameters: [idParameter],
      responses: {
        '200': json(
          'Job',
          object({
            threshold: integer,
            job: ref('Job'),
            match: { anyOf: [ref('Match'), { type: 'null' }] },
          }),
        ),
        ...guarded,
        '404': error('not_found'),
      },
    },
  },
  '/api/jobs/manual': {
    post: {
      summary: 'Add a job by hand, then score it',
      requestBody: body(ref('ManualJob')),
      responses: {
        '200': json('Job already known', ref('ManualJobResult')),
        '201': json('Created', ref('ManualJobResult')),
        '400': invalid(),
        ...guarded,
        '409': error('persona_invalid'),
        ...jsonBodyErrors,
      },
    },
  },
  '/api/jobs/manual/extract': {
    post: {
      summary: 'Read the text of a job page, without saving it',
      requestBody: body(ref('ManualJobUrl')),
      responses: {
        '200': json(
          'Page text',
          object({ apply_url: string, text: string, title_guess: string }),
        ),
        '400': invalid(),
        ...guarded,
        ...jsonBodyErrors,
        '422': error('unreadable_page'),
      },
    },
  },
  '/api/runs': {
    get: {
      summary: 'Latest collection runs',
      parameters: [
        query(
          'limit',
          { type: 'integer', minimum: 1, maximum: 200, default: 50 },
          'Number of runs.',
        ),
      ],
      responses: {
        '200': json(
          'Runs',
          object({
            runs: array(ref('Run')),
            by_source: array(
              object({
                source_id: string,
                runs: integer,
                failed: integer,
                skipped: integer,
              }),
            ),
          }),
        ),
        '400': invalid(),
        ...guarded,
      },
    },
  },
  '/api/resumes/{id}/pdf': {
    get: {
      summary: 'Download the resume PDF',
      parameters: [idParameter],
      responses: {
        '200': {
          description: 'PDF file',
          content: { 'application/pdf': {} },
        },
        ...guarded,
        '404': error('not_found'),
      },
    },
    post: {
      summary: 'Render the resume PDF',
      description:
        'No body. A request with an Origin header must declare application/json.',
      parameters: [idParameter],
      responses: {
        '200': json('Rendered', object({ path: string })),
        ...guarded,
        '404': error('not_found'),
        '409': error('not_ready_for_review'),
        '415': badType,
        '503': error('pdf_not_configured'),
      },
    },
  },
};

export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'Hearthway API',
    version: '1',
    description:
      'The API has no authentication of its own: it listens on loopback, or behind an authenticated proxy that controls access.',
    license: { name: 'MIT', identifier: 'MIT' },
  },
  paths,
  components: { schemas },
};
