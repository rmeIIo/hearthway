export interface Migration {
  version: number;
  name: string;
  sql: string;
}

// Released migrations are frozen: change the schema by appending a new one.
export const migrations: Migration[] = [
  {
    version: 1,
    name: 'initial',
    sql: `
      CREATE TABLE search_profile (
        id INTEGER PRIMARY KEY,
        keyword TEXT,
        location TEXT,
        experience_levels TEXT,
        remote INTEGER NOT NULL CHECK (remote IN (0, 1)),
        source_ids TEXT,
        enabled INTEGER NOT NULL CHECK (enabled IN (0, 1))
      );

      CREATE TABLE source (
        id TEXT NOT NULL PRIMARY KEY,
        kind TEXT,
        config_json TEXT,
        enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
        min_interval_seconds INTEGER
      );

      CREATE TABLE run (
        id INTEGER PRIMARY KEY,
        "trigger" TEXT,
        started_at TEXT,
        finished_at TEXT,
        summary_json TEXT
      );

      CREATE TABLE persona_version (
        hash TEXT NOT NULL PRIMARY KEY,
        loaded_at TEXT
      );

      CREATE TABLE job (
        id INTEGER PRIMARY KEY,
        canonical_url TEXT UNIQUE,
        dedup_hash TEXT,
        source_id TEXT REFERENCES source(id),
        search_profile_id INTEGER REFERENCES search_profile(id),
        run_id INTEGER REFERENCES run(id),
        title TEXT,
        company TEXT,
        location TEXT,
        description TEXT,
        apply_url TEXT,
        lang TEXT,
        status TEXT,
        discard_reason TEXT,
        first_seen TEXT,
        last_seen TEXT
      );

      CREATE TABLE job_match (
        id INTEGER PRIMARY KEY,
        job_id INTEGER REFERENCES job(id),
        persona_hash TEXT REFERENCES persona_version(hash),
        score INTEGER,
        breakdown_json TEXT,
        gaps_json TEXT,
        model TEXT,
        prompt_version TEXT,
        created_at TEXT,
        stale INTEGER NOT NULL CHECK (stale IN (0, 1))
      );

      CREATE TABLE resume (
        id INTEGER PRIMARY KEY,
        job_id INTEGER REFERENCES job(id),
        persona_hash TEXT REFERENCES persona_version(hash),
        lang TEXT,
        content_json TEXT,
        pdf_path TEXT,
        state TEXT,
        model TEXT,
        rules_version TEXT,
        created_at TEXT
      );

      CREATE TABLE validation_result (
        id INTEGER PRIMARY KEY,
        resume_id INTEGER REFERENCES resume(id),
        rule_id TEXT,
        passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
        detail TEXT
      );

      CREATE TABLE stage_event (
        id INTEGER PRIMARY KEY,
        job_id INTEGER REFERENCES job(id),
        from_stage TEXT,
        to_stage TEXT,
        note TEXT,
        at TEXT
      );

      CREATE INDEX job_source_id ON job(source_id);
      CREATE INDEX job_search_profile_id ON job(search_profile_id);
      CREATE INDEX job_run_id ON job(run_id);
      CREATE INDEX job_match_job_id ON job_match(job_id);
      CREATE INDEX job_match_persona_hash ON job_match(persona_hash);
      CREATE INDEX resume_job_id ON resume(job_id);
      CREATE INDEX resume_persona_hash ON resume(persona_hash);
      CREATE INDEX validation_result_resume_id ON validation_result(resume_id);
      CREATE INDEX stage_event_job_id ON stage_event(job_id);
    `,
  },
  {
    version: 2,
    name: 'llm_call',
    sql: `
      CREATE TABLE llm_call (
        id INTEGER PRIMARY KEY,
        day TEXT NOT NULL,
        purpose TEXT NOT NULL,
        at TEXT NOT NULL
      );

      CREATE INDEX llm_call_day ON llm_call(day);
    `,
  },
  {
    version: 3,
    name: 'privacy_consent',
    sql: `
      CREATE TABLE privacy_consent (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        disclosure_hash TEXT NOT NULL,
        accepted_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 4,
    name: 'source_call',
    sql: `
      CREATE TABLE source_call (
        id INTEGER PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES source(id),
        day TEXT NOT NULL,
        at TEXT NOT NULL
      );

      CREATE INDEX source_call_source_day ON source_call(source_id, day);
    `,
  },
  {
    version: 5,
    name: 'resume_prompt_version',
    sql: 'ALTER TABLE resume ADD COLUMN prompt_version TEXT;',
  },
  {
    version: 6,
    name: 'job_missed_runs',
    sql: 'ALTER TABLE job ADD COLUMN missed_runs INTEGER NOT NULL DEFAULT 0;',
  },
  {
    version: 7,
    name: 'resume_style_accepted',
    sql: `ALTER TABLE resume ADD COLUMN style_accepted INTEGER NOT NULL DEFAULT 0
      CHECK (style_accepted IN (0, 1));`,
  },
  {
    version: 8,
    name: 'source_blocked_until',
    sql: 'ALTER TABLE source ADD COLUMN blocked_until TEXT;',
  },
  {
    version: 9,
    name: 'source_block_count',
    sql: 'ALTER TABLE source ADD COLUMN block_count INTEGER NOT NULL DEFAULT 0;',
  },
  {
    version: 10,
    name: 'source_rotation_started_at',
    sql: 'ALTER TABLE source ADD COLUMN rotation_started_at TEXT;',
  },
];
