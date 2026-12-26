# SRD — Hearthway

An open-source, self-hosted job search funnel: it finds jobs, scores how well each one matches your persona, generates a tailored resume, and takes you to the link where you apply.

**Version:** 1.2 (draft for approval) · **Product license:** MIT · **Product language:** English (README, docs and UI)

---

## 1. Context

### 1.1 Current situation

Job seekers usually assemble a patchwork: manual searches on several sites, a spreadsheet to remember where they applied, and sometimes a homemade script or workflow that only collects links. That setup has clear limits:

| Limitation | Effect |
|---|---|
| Collection keeps only title, company, location and link | Without the job description there is no way to measure fit. |
| A single source, usually obtained by scraping | Fragile, prone to blocking and to terms-of-use problems. |
| A spreadsheet as the database | It does not track stages, dates, notes or resume versions. |
| The resume is adapted by hand, job by job | Slow, and easy to get a number wrong or miss a requirement. |
| Ready-made products are paid or closed | They need a subscription, send personal data to third parties and cannot be audited. |

### 1.2 Why we are doing this

Job seekers repeat three expensive tasks: **triaging** dozens of jobs, **tailoring** the resume to each one, and **remembering** where they applied. Hearthway automates the first two and organizes the third. Deciding to apply, and applying, always stay with the person, because each job may live on a different site.

Product principles:

1. **100% free to run.** Only free sources and open-source software. The only possible cost is the LLM provider the user chooses; local mode (Ollama) costs nothing.
2. **Self-hosted and open.** Runs in one container (main targets: Umbrel and Docker Compose), MIT license, no central service.
3. **The human decides.** No automatic applications, ever. The system takes the user to the application link.
4. **Nothing invented.** The resume only uses facts that are in the user's persona and that the user confirmed.
5. **Your own persona.** Each person builds their persona inside the app. The repository ships only a fictional example persona.

### 1.3 Scope and out of scope

**In (MVP):** persona built in the app, collection, match, PDF resume, funnel, scheduler, notifications, installation recipe.

**Out (by decision):** automatic applications; multi-user; built-in login; Postgres; LaTeX template; importers for specific third-party tools; `.docx`, cover letter and interview-prep integration (post-MVP, see section 8).

### 1.4 Glossary

| Term | Meaning |
|---|---|
| Persona | A set of files (YAML + markdown) with the user's identity, preferences, experiences, achievements and skills. Created and edited by the app. Single source of truth. |
| Connector | A module that fetches jobs from one source and returns the common format. |
| Search profile | Keywords, location, level and remote flag that define what to collect. |
| Match | A 0 to 100 fit score between a job and the persona, with an explanation and gaps. |
| Rules pack | Versioned validators in `rules/` that approve or block a resume. |
| ATS | The applicant tracking system companies use to screen applications. |

---

## 2. Design / Architecture

### 2.1 Component architecture

One container with a Node/TypeScript backend, a React/Vite frontend and SQLite in a single file. External integrations (such as n8n) are optional and talk to the API.

```mermaid
flowchart LR
    subgraph User["User"]
        B["Browser"]
    end

    subgraph Proxy["Access layer (outside the app)"]
        P["Authenticated proxy<br/>Umbrel login or Tinyauth"]
    end

    subgraph HW["Hearthway container (127.0.0.1 by default)"]
        UI["Web UI (React/Vite)"]
        PED["Persona editor"]
        PAI["Persona assistant<br/>(AI, optional)"]
        API["REST API + OpenAPI"]
        SCH["Internal scheduler (cron)"]
        COL["Collection<br/>pluggable connectors"]
        PRE["Deterministic pre-filter"]
        MAT["Match engine"]
        RES["Resume generator"]
        VAL["Validators (rules/)"]
        PDF["HTML to PDF"]
        NOT["Notifications"]
        DB[("SQLite")]
        PER[/"data/persona/*.yaml, *.md"/]
        FS[/"data/resumes/*.pdf"/]
    end

    subgraph Ext["External"]
        SRC["Job sources<br/>LinkedIn guest, Remotive,<br/>Arbeitnow, RemoteOK,<br/>Greenhouse, Lever"]
        LLM["LLM provider<br/>(OpenAI-compatible)<br/>DeepSeek, OpenRouter,<br/>Anthropic, OpenAI, Ollama"]
        INT["Optional integrations<br/>(n8n, webhook)"]
        OUT["Webhook, SMTP, ntfy"]
    end

    B --> P --> UI --> API
    UI --> PED --> PER
    PED --> PAI
    PAI --> LLM
    SCH --> COL
    API --> COL
    COL --> SRC
    COL --> PRE --> DB
    API --> MAT
    MAT --> PER
    MAT --> LLM
    MAT --> DB
    API --> RES
    RES --> PER
    RES --> LLM
    RES --> VAL
    VAL --> PDF --> FS
    RES --> DB
    NOT --> OUT
    SCH --> NOT
    INT <--> API
```

### 2.2 Sequence: from collection to a ready resume

```mermaid
sequenceDiagram
    autonumber
    participant S as Scheduler
    participant C as Connector
    participant F as Job source
    participant D as SQLite database
    participant M as Match engine
    participant L as LLM
    participant U as User
    participant R as Resume generator
    participant V as Validators

    S->>C: run search profile
    C->>F: fetch job list
    F-->>C: title, company, location and link
    C->>D: deduplicate by canonical URL and by hash
    C->>D: apply pre-filter and store discard reason
    C->>F: fetch description of approved jobs
    F-->>C: full description
    C->>D: save new jobs
    D->>M: jobs without a match for the current persona
    M->>L: persona without sensitive fields, job and criteria
    L-->>M: score per criterion and gaps
    M->>D: save match with persona version
    S->>U: digest of jobs above the threshold
    U->>R: generate resume for the job
    R->>L: selected persona facts, job and rules
    L-->>R: structured resume
    R->>V: check facts, ATS, keywords and length
    alt approved
        V-->>R: all rules passed
        R->>D: save resume as ready for review, plus PDF
        U->>D: review, open the link and mark Applied
    else rejected
        V-->>R: errors per rule
        R->>L: one more attempt with the errors
        R->>D: if rejected again, save as blocked with the reasons
    end
```

### 2.3 Job states (funnel)

Solid arrows into the next stage are the normal path. Dashed arrows are automatic exits; the other arrows are user decisions.

```mermaid
flowchart LR
    subgraph Triage["Triage (automatic)"]
        N["New"] -->|"match computed"| T["Triaged"]
    end

    subgraph Application["Application (user decision)"]
        RR["Resume ready"] -->|"user applies and marks"| A["Applied"]
        A --> I["Interview"]
        I --> O["Offer"]
    end

    T -->|"resume validated"| RR

    N -->|"pre-filter or user"| D["Discarded"]
    T -->|"user discards"| D
    A -->|"no reply or rejection"| RJ["Rejected"]
    I --> RJ

    N -.->|"disappears from source"| X["Possibly closed"]
    T -.->|"disappears from source"| X
    X -.->|"reappears"| T
    X -->|"user discards"| D
```

### 2.4 Data model

The persona lives in files (not in the database). The database stores what changes over time.

```mermaid
erDiagram
    SEARCH_PROFILE ||--o{ JOB : "finds"
    SOURCE ||--o{ JOB : "originates"
    JOB ||--o{ MATCH : "receives"
    JOB ||--o{ RESUME : "generates"
    JOB ||--o{ STAGE_EVENT : "records"
    MATCH }o--|| PERSONA_VERSION : "computed with"
    RESUME }o--|| PERSONA_VERSION : "based on"
    RESUME ||--o{ VALIDATION_RESULT : "validated by"
    RUN ||--o{ JOB : "collects"

    SEARCH_PROFILE {
        int id PK
        text keyword
        text location
        text experience_levels
        bool remote
        text source_ids
        bool enabled
    }
    SOURCE {
        text id PK
        text kind
        text config_json
        bool enabled
        int min_interval_seconds
    }
    JOB {
        int id PK
        text canonical_url UK
        text dedup_hash
        text source_id FK
        text title
        text company
        text location
        text description
        text apply_url
        text lang
        text status
        text discard_reason
        datetime first_seen
        datetime last_seen
    }
    PERSONA_VERSION {
        text hash PK
        datetime loaded_at
    }
    MATCH {
        int id PK
        int job_id FK
        text persona_hash FK
        int score
        text breakdown_json
        text gaps_json
        text model
        text prompt_version
        datetime created_at
        bool stale
    }
    RESUME {
        int id PK
        int job_id FK
        text persona_hash FK
        text lang
        text content_json
        text pdf_path
        text state
        text model
        text rules_version
        datetime created_at
    }
    VALIDATION_RESULT {
        int id PK
        int resume_id FK
        text rule_id
        bool passed
        text detail
    }
    STAGE_EVENT {
        int id PK
        int job_id FK
        text from_stage
        text to_stage
        text note
        datetime at
    }
    RUN {
        int id PK
        text trigger
        datetime started_at
        datetime finished_at
        text summary_json
    }
```

### 2.5 Persona: creation in the app and file structure

The user builds the persona in the app's editor, with guided forms. The app writes the files; editing them by hand, versioning and exporting remain possible. The AI assistant is optional: from pasted text (for example, an old resume), it proposes a draft that the user reviews item by item.

```mermaid
flowchart TB
    subgraph Create["Creation in the app"]
        M["Guided forms<br/>(always available)"]
        AI["AI assistant<br/>(optional)"]
        AI -->|"draft, nothing counts yet"| REV["Item-by-item review<br/>by the user"]
        M --> VALP["Schema validation"]
        REV -->|"item confirmed"| VALP
    end

    VALP --> A["data/persona/"]
    A --> B["persona.yaml<br/>identity, contact, links,<br/>languages, target"]
    A --> C["preferences.yaml<br/>location, remote, level,<br/>blocklists, match weights"]
    A --> D["experiences/*.md<br/>roles and bullets per language,<br/>each bullet with id, tags,<br/>metric, origin and confirmed"]
    A --> E["skills.yaml<br/>skill, level, evidence"]
    B --> G["fields marked sensitive:<br/>never enter the prompt"]
```

Each bullet carries `id`, `tags`, text per language, `metric` (a value or `PENDING`), `origin` (`user` or `ai`) and `confirmed`. A bullet whose metric is `PENDING`, or that is not confirmed, never reaches an output.

### 2.6 Deployment

```mermaid
flowchart LR
    DEV["Repository (GitHub, MIT)"] --> CI["CI: lint, tests, build"]
    CI --> IMG["Multi-arch Docker image<br/>(amd64, arm64)"]
    IMG --> REG["Image registry"]
    REG --> DC["Docker Compose<br/>(any host)"]
    REG --> UMB["Umbrel app<br/>(umbrel-app.yml + compose)"]
    UMB --> AP["Umbrel app_proxy<br/>(Umbrel login)"]
    DC --> TA["Proxy + Tinyauth<br/>(recipe)"]
    AP --> APP["Hearthway<br/>data/ volume (SQLite, persona, PDFs)"]
    TA --> APP
    APP -->|"backup = copy data/"| BK["User backup"]
```

---

## 3. Functional Requirements

Priority: **Must** = mandatory for the MVP; **Should** = desirable in the MVP; **Could** = post-MVP.

| REQUIREMENT | STORY | PRIORITY |
|---|---|---|
| FR-01 Create and edit the persona in the app | As a user, I want to build my persona with guided forms inside the app (identity, preferences, experiences, skills), without writing files, so I can start quickly. | Must |
| FR-02 AI assistant to draft the persona | As a user, I want to paste a text of mine (for example, an old resume) and get a structured draft, so I do not type everything from scratch. Nothing in the draft counts until I confirm each item. | Should |
| FR-03 Persona stored as files | As a user, I want the app to write the persona as YAML and markdown files in my data directory, so I can version it, back it up and edit it by hand if I want. | Must |
| FR-04 Validate the persona against a schema | As a user, I want to be told while editing about a missing or invalid field (by field name), so I can fix it before spending LLM calls. | Must |
| FR-05 Mark sensitive fields | As a user, I want to mark phone, address, documents and e-mail as sensitive, so they are never sent to an LLM provider. | Must |
| FR-06 Start from the example | As a new user, I want to load a complete fictional persona to see how it looks and adapt it. | Must |
| FR-07 Manage search profiles | As a user, I want to create, edit and disable search profiles (keyword, location, level, remote), so I control what is collected. | Must |
| FR-08 LinkedIn guest connector | As a user, I want to collect jobs from LinkedIn without logging in, with a minimum interval between calls and handling of 429 blocks. | Must |
| FR-09 Open API connectors | As a user, I want to collect from Remotive, Arbeitnow, RemoteOK, Greenhouse and Lever (by slug list), respecting each one's limits and attribution rules. | Should (at least 1 in the MVP; all by v1.0) |
| FR-10 Manual job entry | As a user, I want to paste a URL or the text of a job from any site, so it is triaged like the others. | Must |
| FR-11 Single connector contract | As a contributor, I want to implement a connector that returns the common job format, so I can add sources without touching the core. | Must |
| FR-12 Fetch the job description | As a user, I want the system to fetch the full description of jobs that passed the pre-filter, so the match has something to analyze. | Must |
| FR-13 Deduplicate jobs | As a user, I do not want to see the same job twice, even when it comes from different sources. | Must |
| FR-14 Deterministic pre-filter | As a user, I want filters for location, remote, level and allow/block lists on the title, so no LLM calls are spent on irrelevant jobs. | Must |
| FR-15 Record the discard reason | As a user, I want to see why a job was discarded, so I can tune the filters. | Should |
| FR-16 Two-stage match | As a user, I want a 0 to 100 score per job, computed by the LLM with configurable criteria and weights, after the pre-filter. | Must |
| FR-17 Explain the match | As a user, I want to see the score per criterion and the gaps ("the job asks for X, the persona does not have it"), so I can decide whether it is worth applying. | Must |
| FR-18 Match cache and versioning | As a user, I want a job's match not to be recomputed needlessly, and to be marked outdated when the persona changes. | Must |
| FR-19 Reprocess with a cost estimate | As a user, I want to reprocess outdated matches only when I say so, seeing beforehand how many LLM calls will be made. | Should |
| FR-20 Generate a resume per job | As a user, I want a resume assembled from the persona facts that best fit the job, in the job's language (PT or EN). | Must |
| FR-21 Validate the resume with a rules pack | As a user, I want the resume to reach "ready for review" only after it passes the rules (facts, ATS, keywords, length). | Must |
| FR-22 Retry with the errors | As a user, I want the system, when a resume is rejected, to retry once with the reported errors, and to block it with the reasons if it still fails. | Should |
| FR-23 Export PDF | As a user, I want to download the resume as a one-column PDF, without icons, with extractable text. | Must |
| FR-24 Review and edit before use | As a user, I want to see and edit the generated resume text before downloading; the edit goes through the validators again. | Should |
| FR-25 Job list by match | As a user, I want to see jobs sorted by match, with filters by stage and source. | Must |
| FR-26 Funnel kanban | As a user, I want to drag a job between stages (New, Triaged, Resume ready, Applied, Interview, Offer, Discarded, Rejected). | Must |
| FR-27 Open the apply link | As a user, I want an "Open apply link" button on the job, so I go straight to the site where I will apply. | Must |
| FR-28 Mark stages manually | As a user, I want to mark "Applied" and later stages myself, with a date and a note. | Must |
| FR-29 Stage history | As a user, I want to see when each job changed stage. | Should |
| FR-30 Possibly closed jobs | As a user, I want jobs that disappear from their source to be marked "possibly closed" instead of being deleted. | Should |
| FR-31 Internal scheduler | As a user, I want to configure how often collection runs (cron). Default: 3 times per weekday and once on weekends. | Must |
| FR-32 Notification digest | As a user, I want a summary of only the jobs above a match threshold, sent by webhook, SMTP or ntfy. | Should |
| FR-33 REST API with OpenAPI | As an advanced user, I want a documented API to integrate n8n or other systems. | Must |
| FR-34 Configure the LLM provider | As a user, I want to choose the provider and model through environment variables (base URL, key, model), including local Ollama. | Must |
| FR-35 Privacy notice on first use | As a user, I want to see exactly what will be sent to the provider before the first call, and confirm it. | Must |
| FR-36 Export data | As a user, I want to export jobs, stages and resumes, so I am not locked into the product. | Could |
| FR-37 Export `.docx` | As a user, I want to download the resume as `.docx`. | Could (post-MVP) |
| FR-38 Cover letter | As a user, I want to generate a short letter when the job warrants one. | Could (post-MVP) |
| FR-39 Interview-prep integration | As a user, I want to take the job and the resume to a preparation tool when the stage is "Interview". Scope and business rules are not defined yet and must be gathered before this enters the roadmap. | Could (post-MVP) |
| FR-40 Installation recipe | As a user, I want to install with Docker Compose and as an Umbrel app by following a step-by-step guide. | Must |

---

## 4. Non-Functional Requirements

| REQUIREMENT | DESCRIPTION | CHARACTERISTIC |
|---|---|---|
| NFR-01 Zero operating cost | The product must not depend on a paid service: only free sources and open-source software. The LLM is chosen by the user; with local Ollama the cost is zero. | Economy / Accessibility |
| NFR-02 Self-hosted on modest hardware | Runs in one container using at most 1 GB of RAM at rest, as a multi-arch image (amd64 and arm64) for Umbrel and Raspberry Pi. | Portability / Efficiency |
| NFR-03 Quick installation | From `docker compose up` to the first triaged job in at most 30 minutes, following the documentation alone. | Usability |
| NFR-04 No built-in authentication | The app implements no login. It listens on `127.0.0.1` by default and only starts on `0.0.0.0` with the flag that confirms an authenticated proxy. | Security |
| NFR-05 Access recipes | MVP: Umbrel recipe (Umbrel login) and Tinyauth recipe. Authelia and others are documented later. | Security / Maintainability |
| NFR-06 Data privacy | Persona, jobs and resumes live in the user's `data/` volume, outside Git. No telemetry. External calls only to the configured sources and LLM provider. | Privacy |
| NFR-07 Sensitive fields protected | Fields marked `sensitive` never enter a prompt or a log; they enter the PDF only at final assembly, by substitution. Text sent to the persona assistant also goes through local masking. | Security / Privacy |
| NFR-08 Secrets | API keys only through environment variables or a secrets file; never in the database, logs or API responses. | Security |
| NFR-09 Provider-agnostic LLM | One OpenAI-compatible interface covers DeepSeek, OpenRouter, OpenAI, Anthropic (through a compatible endpoint) and Ollama. Switching provider needs no code change. | Interoperability |
| NFR-10 Versioned prompts | Prompts and criteria live in the repository with a version; each match and resume stores `model`, `prompt_version` and `rules_version`. | Traceability / Reproducibility |
| NFR-11 Deterministic validation after the LLM | The LLM output is never the only barrier: non-AI validators run afterwards and block. | Reliability |
| NFR-12 Collection resilience | A failing source does not stop the others; retries with backoff; the error is recorded in the `RUN` and visible in the UI. | Reliability |
| NFR-13 Respect for sources | Configurable minimum interval per connector; limits and attribution requirements declared in each connector. | Compliance / Ethics |
| NFR-14 Triage performance | Pre-filter of 500 jobs in at most 5 s; a UI list of 1,000 jobs loads in at most 2 s. | Performance |
| NFR-15 Generation performance | PDF generated within 10 s of the LLM response, on Umbrel-class hardware. | Performance |
| NFR-16 Backup and data migration | All state lives in `data/`; copying the directory is the backup. Database and persona schema migrations are automatic and take a safety copy first. | Operability |
| NFR-17 Basic observability | Structured JSON logs, a `/health` endpoint, counts of runs and errors per source. | Operability |
| NFR-18 Testability | Automated coverage of the business rules (pre-filter, deduplication, validators, state machine). Connectors tested with recorded responses, without network. | Testability |
| NFR-19 Extensibility | A new connector, validator or resume template is added without changing the core. | Extensibility |
| NFR-20 Accessibility and UI | Responsive UI, keyboard navigable, adequate contrast, English interface with strings extractable for translation. | Accessibility / Internationalization |
| NFR-21 Documentation | README, installation guide, persona guide, connector guide, privacy policy and a sources-usage notice, in English. | Maintainability |
| NFR-22 License | MIT; dependencies with compatible licenses, verified in CI. | Compliance |
| NFR-23 Maintainer-agnostic repository | Code, examples, tests and documentation contain no personal data, names, paths or tools of the maintainer. Every example uses fictional data. | Portability / Compliance |

---

## 5. Business Rules

| RULE | DESCRIPTION |
|---|---|
| BR-01 The human decides | The system never submits an application. The "Applied" stage is set only by the user. The system only offers the application link (`apply_url`). |
| BR-02 The persona is the only source of facts | Every fact, number, role, date and technology in the resume must exist in the persona and be confirmed. The validator compares the resume with the allowed facts; any item without a source fails. |
| BR-03 No invented metrics | A bullet whose metric is `PENDING` does not enter the resume. An order of magnitude is allowed only with the user's authorization in the persona and is marked with `~`. The AI never fills in a metric. |
| BR-04 Sensitive fields never go to the LLM | Before the prompt is built, everything marked sensitive is removed. In the PDF, those fields are inserted by substitution after the LLM. |
| BR-05 Collection flow | Search profile, connector, deduplication, pre-filter, description fetch, persistence and match. Each job carries its source and the reason for any discard. |
| BR-06 Deduplication | Key 1: canonical URL (without tracking parameters). Key 2: normalized hash of company, title and location. A hit on either means the same job: update `last_seen` and keep the history. |
| BR-07 Pre-filter | A job is discarded if: its title matches the blocklist; or its title matches no allowed term (when an allowlist exists); or its location, remote mode or level contradicts the preferences. Block wins over allow. Each discard stores its reason. |
| BR-08 Two-stage match | The LLM is called only for jobs that passed the pre-filter and have a description. The final score is the weighted sum of the criteria: required skills, desired skills, seniority, domain and location. The weights are in `preferences.yaml` and add up to 100. |
| BR-09 Explicit gaps | Every match lists the job requirements the persona does not prove. A missing required skill caps the maximum score at a configurable ceiling (default: 70). |
| BR-10 Match cache | A match is identified by job, persona hash, prompt version and model. If none of them changed, it is reused. If the persona changed, the match is marked `stale` and not recomputed automatically. |
| BR-11 Threshold | Only jobs with a match at or above the threshold (default: 70) enter the notification digest and the list highlight. Jobs below the threshold remain searchable. |
| BR-12 Resume content selection | Start from the persona bullets; choose and order those that answer the job's requirements, cutting what does not help. The job's technology must appear inside bullets with real use, not only in the skills list. |
| BR-13 Language | The resume is produced in the language detected for the job (PT or EN), using the persona's per-language texts. If the persona lacks that language, the system warns and does not translate facts on its own. |
| BR-14 Bullet format | Past-tense verb in implicit first person, impact with a number, contribution and technology at the end. At most 2 lines, no "etc." and no sub-bullets. |
| BR-15 Structure and ATS rules | One column; order: header, summary, experience, projects, skills, education; no photo, icons, skill bars or prohibited data (age, marital status, documents, full address); at most 4 links; PDF with extractable text and correct accents; 1 page under 5 years of experience, 2 above, never 3. |
| BR-16 Keyword coverage | Job terms missing from the resume are listed. If the persona has evidence, they enter a real bullet; if not, they stay as a gap and are never added. |
| BR-17 Approval by validators | The resume reaches "ready for review" only if every mandatory rule passes. If rejected, one more attempt receives the errors; if rejected again, it is "blocked" with the reasons. The fact rules (BR-02, BR-03, BR-04) cannot be bypassed. |
| BR-18 Editing by the user | The user can edit the resume. The edit runs the validators again. Style rules can be accepted with a warning; fact rules cannot. |
| BR-19 State machine | The valid transitions are in diagram 2.3. Going back a stage is allowed and recorded in the history. Every change creates a `STAGE_EVENT`. |
| BR-20 Closed jobs | A job missing from 3 consecutive runs of the same source becomes "possibly closed" and leaves the default lists. If it reappears, it returns to its previous stage. Jobs in "Applied" or beyond are never hidden. |
| BR-21 Respect for sources | Each connector declares a minimum interval, a daily limit and any attribution requirement. The scheduler does not exceed them. LinkedIn is labeled "best effort", is opt-in and can be turned off. On a block (429) that source's run stops and resumes on the next cycle. |
| BR-22 Privacy notice | On first use of the LLM (match, resume or persona assistant) the system shows what will be sent and requires confirmation. Without confirmation there is no call to the provider. |
| BR-23 No provider configured | The system collects and filters, but does not compute matches, generate resumes or offer the persona assistant. It points to the configuration step. Manual persona creation remains available. |
| BR-24 Visible reprocessing cost | Reprocessing `stale` matches requires confirmation showing the number of calls. It never runs on its own. |
| BR-25 Persona created in the app | The app writes the files in `data/persona/`, and editing the files by hand remains valid. Each item has `origin` (`user` or `ai`) and `confirmed`. An item of AI origin counts only after explicit user confirmation. Text sent to the assistant is masked locally (detected phone, e-mail, documents and address) before sending, and the masked value goes back to the corresponding sensitive field. The persona schema has a version and migrations. |
| BR-26 Network exposure | The app accepts connections from outside the loopback only if the variable `HEARTHWAY_BEHIND_AUTH_PROXY=true` is set. Otherwise it refuses to start on `0.0.0.0`. |

---

## 6. Risks

| RISK | PROBABILITY | IMPACT | MITIGATION |
|---|---|---|---|
| R1 LinkedIn guest changes or blocks scraping | High | High (best-known source) | Isolated, switchable connector; interval and retries; tests with recorded responses; alternative sources; "best effort" notice; manual entry always available. |
| R2 LinkedIn terms of use forbid scraping | Medium | Medium (risk to the user and to the project's image) | Clear notice in the README and on first use; opt-in connector; no automation of account actions; no login. |
| R3 The LLM invents facts in the resume or the persona | Medium | High | BR-02, BR-03 and BR-25: deterministic validation after the LLM; item-by-item confirmation of what the AI proposes; generation only from selected facts; human review; adversarial tests. |
| R4 Personal data leaks to the LLM provider | Medium | High | Sensitive fields kept out of the prompt (BR-04); masking in the persona assistant; privacy notice (BR-22); local mode with Ollama; no prompt logging by default. |
| R5 Instance exposed without authentication | Medium | High | Loopback by default; refusal of `0.0.0.0` without the flag (BR-26); Umbrel and Tinyauth recipes; risk documentation. |
| R6 Match quality is inconsistent across models | High | Medium | Explicit criteria and weights; validated structured output; prompt version and model recorded; a sample check against the user's judgment (80% target). |
| R7 LLM cost gets out of control | Medium | Medium | Pre-filter before the LLM; cache by version; manual reprocessing with an estimate; configurable daily call limit. |
| R8 A resume passes the rules but is poor | Medium | Medium | Mandatory human review before use; rules evolve in `rules/`; quality sampling in the first weeks. |
| R9 Building the persona is laborious and puts users off | Medium | Medium | Guided editor in the app; optional AI assistant; example persona; only the essential fields are required. |
| R10 Free sources have low volume or coverage | High | Medium | Manual entry; Greenhouse and Lever by slug list; connector architecture open to contributions. |
| R11 Open API terms and limits change | Medium | Low | Each connector declares its limits; verifying the terms in the official documentation is part of each connector's task. |
| R12 Dependence on a single maintainer | High | Medium | Lean MVP scope; contribution docs; automated tests; simple architecture. |
| R13 PDF generation is heavy on small hardware | Medium | Medium | Evaluate headless Chromium and WeasyPrint; memory limit; on-demand generation, one at a time. |
| R14 Project name or domain conflict | Low | Low | Reserve the domain and handles before publishing. |
| R15 The maintainer's personal data leaks into the public repository | Medium | Medium | NFR-23; repository review before publishing; examples with fictional data only; `data/` in `.gitignore`. |

---

## 7. Test Cases

| GIVEN | WHEN | THEN | PRIORITY |
|---|---|---|---|
| the user opens the app with no persona | they fill in the guided editor and save | the files are written to `data/persona/` and the persona gets a version hash | High |
| a required persona field is empty | the user tries to save | the editor points to the field and does not write | High |
| the persona was edited by hand in the files | the app reloads | the persona is validated and accepted, or refused with the reason | Medium |
| the user chooses to start from the example | they confirm | the fictional persona is loaded and can be edited | Medium |
| a field is marked sensitive | the match prompt is built | the prompt does not contain the field's value | High |
| a field is marked sensitive | the PDF is generated | the PDF contains the value, inserted after the LLM response | High |
| the user pastes an old resume into the assistant | the assistant returns a draft | every item has `origin: ai` and `confirmed: false`, and none is used in a resume | High |
| the pasted text has a phone, e-mail and document number | the assistant is called | the text sent to the provider is masked | High |
| the AI draft contains a result number | the user reviews it | the metric stays `PENDING` until the user supplies the value | High |
| an item of AI origin is not confirmed | the resume is generated | the item does not appear in the resume | High |
| no privacy confirmation has been given | the user requests the first match | no call is made to the provider and the notice is shown | High |
| the same job arrives from two sources with different URLs but the same company, title and location | deduplication runs | a single record exists and `last_seen` is updated | High |
| a job title contains a blocklist term and an allowlist term | the pre-filter runs | the job is discarded with the reason "block" | High |
| a job passed the pre-filter but has no description | the match is requested | the system fetches the description first and only then calls the LLM | High |
| a job requires a mandatory skill the persona lacks | the match is computed | the gap is listed and the score does not exceed the configured ceiling | High |
| a job already has a match for the current persona, prompt and model | the match is requested again | the stored result is reused and the LLM is not called | High |
| the persona changed after a match | the persona is saved | the match becomes `stale` and nothing is recomputed on its own | High |
| there are 12 `stale` matches | the user requests reprocessing | the UI shows "12 calls" and runs only after confirmation | Medium |
| a persona bullet has a `PENDING` metric | the resume is generated | the bullet does not appear in the resume and the user is warned | High |
| the LLM returns a bullet with a number that is not in the persona | the facts validator runs | the resume is rejected with the item pointed out | High |
| the resume was rejected on the first attempt | the second attempt is also rejected | the state is "blocked" with the reasons and no PDF is released | High |
| the resume passed all rules | the user opens the job | the state is "ready for review" and the PDF is available | High |
| the PDF was generated | the text is extracted | accents are correct, there is one column and no icon characters | High |
| the job is in English and the persona has texts in both languages | the resume is generated | it comes out in English using the persona's EN texts | Medium |
| the job is in English and the persona only has PT | the resume is requested | the system warns and does not translate facts on its own | Medium |
| the job is in "Resume ready" | the user clicks "Open apply link" | the `apply_url` opens in a new tab and the stage stays the same | High |
| the job is in "Resume ready" | the user marks "Applied" | a `STAGE_EVENT` with a date is created and the job moves column | High |
| the user tries to move from "New" straight to "Interview" | the transition is requested | the transition is refused by the state machine | Medium |
| LinkedIn answers 429 to every search | collection runs | that source's run stops with an error recorded and the other sources continue | High |
| a source is turned off in the configuration | collection runs | no call is made to that source | Medium |
| a job disappears from its source for 3 consecutive runs | the third run ends | the job becomes "possibly closed" | Medium |
| a job is in "Applied" and disappears from its source | 3 runs pass | the job stays visible in its stage | Medium |
| `HEARTHWAY_BEHIND_AUTH_PROXY` is not set | the app starts with host `0.0.0.0` | the process refuses to start with an explanatory message | High |
| the configured provider is local Ollama | the match is computed | no call leaves the machine to an external provider | Medium |
| no LLM provider is configured | the user opens the persona editor | the manual form works and the AI assistant shows as unavailable with the configuration step | High |
| the digest is configured with threshold 70 | 3 new jobs score 82, 71 and 55 | the digest lists the first two and omits the third | Medium |
| a new connector follows the contract | the contract test runs | the connector passes without changing the core | Medium |
| the repository is ready to publish | the personal-data check runs | no file contains the maintainer's personal names, paths or identifiers | Medium |

---

## 8. Rollout Plan

### 8.1 MVP scope

- Persona created and edited in the app, stored as files, with schema, sensitive fields, an example persona and an optional AI assistant.
- Collection: LinkedIn guest, **one** open API (Remotive, Arbeitnow or RemoteOK) and manual job entry.
- Pre-filter, deduplication, description fetch.
- Two-stage match with a 0 to 100 score, breakdown and gaps.
- Resume: HTML to PDF, `rules/` validators, PT/EN language.
- UI: list by match, kanban, job page with the "Open apply link" button.
- Internal scheduler, digest by webhook and ntfy (SMTP if time allows).
- REST API with OpenAPI.
- Installation recipe: Docker Compose and Umbrel app, with the Umbrel and Tinyauth access recipes.

### 8.2 Feature flags and configuration

| Flag / variable | Default | Purpose |
|---|---|---|
| `SOURCE_LINKEDIN_ENABLED` | `false` | Turns on the LinkedIn scraping connector (opt-in). |
| `SOURCE_<NAME>_ENABLED` | `false` | Turns on each open API connector. |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | empty | OpenAI-compatible provider. |
| `LLM_DAILY_CALL_LIMIT` | `200` | Daily call ceiling. |
| `MATCH_THRESHOLD` | `70` | Threshold for the digest and the highlight. |
| `PERSONA_AI_ASSIST_ENABLED` | `true` | Shows the AI assistant in the persona editor (works only with a configured provider). |
| `HEARTHWAY_BEHIND_AUTH_PROXY` | `false` | Allows listening outside the loopback. |
| `HEARTHWAY_HOST` | `127.0.0.1` | Address the server listens on. |
| `HEARTHWAY_PORT` | `3000` | Port the server listens on. |
| `HEARTHWAY_SECRETS_FILE` | empty | Optional `KEY=value` file; real environment variables override it. |
| `NOTIFY_WEBHOOK_URL`, `NOTIFY_NTFY_URL` | empty | Digest channels. |

### 8.3 Migration

As a new product, the MVP has no legacy data to migrate and ships no importers for specific tools. The needs are:

1. **Database schema:** versioned migrations, applied when the container starts, with a safety copy of `data/` first.
2. **Persona schema:** a `schema_version` field in the files and automatic migrations between versions, with the same safety copy.
3. **Prompt and rules evolution:** `prompt_version` and `rules_version` stored on every match and resume, so it is clear what became outdated after an update.
4. **Export (Could):** the exported format for jobs and stages is the basis for community-contributed importers after the MVP.

### 8.4 Roadmap

| Phase | Deliverable | Exit criterion |
|---|---|---|
| 0.0 Foundation | Repository, MIT license, persona schema, example persona, container skeleton, CI, domain and handles reserved | CI green, example persona validated, personal-data check passing |
| 0.1 Persona and collection | Persona editor (forms), search profiles, LinkedIn and one open API connector, manual entry, deduplication, pre-filter, job list | Persona created through the UI alone and scheduled collection running, with no duplicates |
| 0.2 Match and assistant | LLM provider, privacy notice, two-stage match, cache, breakdown and gaps, persona AI assistant, digest | A sample of 20 jobs evaluated against the user's judgment |
| 0.3 Resume | Generator, validators, PDF, job language, review and editing | Resumes for 10 real jobs approved with no invented facts |
| 0.4 Funnel | Kanban, history, apply button, closed jobs | Daily use for 2 weeks |
| 1.0 Public MVP | Complete docs, Umbrel and Tinyauth recipe, documented API, sources notice, multi-arch image | Installation by a third party in at most 30 min |
| Post-1.0 | More connectors, Authelia and other recipes, `.docx`, cover letter, data export, UI translation, interview-prep integration (after gathering the rules, see FR-39) | Prioritized by usage and contributions |

---

## 9. Success Measurement

These targets are proposals and will be adjusted after the MVP, based on real measurements.

| METRIC | TARGET |
|---|---|
| Time from installation to the first triaged job (following the documentation) | ≤ 30 minutes |
| Time to create the persona in the app (with or without the AI assistant) | ≤ 20 minutes |
| Resumes approved by the validators on the first attempt | ≥ 90% |
| Invented facts or metrics found in a sampled audit of resumes | 0 |
| Reduction in the time to triage 20 jobs, compared with the manual time the user measured before adopting it | ≥ 60% |
| Agreement between matches above 70 and the user's judgment on a sample | ≥ 80% |
| LLM calls per new job that passed the pre-filter | ≤ 1 (cached match on later runs) |
| Scheduled collection runs finished without a fatal error | ≥ 95% |
| Automatic applications submitted by the system | 0 (by design) |
| Sensitive fields found in prompts sent to the LLM (automated test) | 0 |
| Instances that start exposed without the authenticated-proxy flag | 0 (startup refusal) |
| Occurrences of the maintainer's personal data in the repository (automated check) | 0 |
