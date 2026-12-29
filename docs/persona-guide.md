# Persona guide

Your persona is what Hearthway knows about you: who you are, what you are looking
for, what you did and which skills you have. Jobs are filtered and scored against
it. It is a few text files that you can edit in the browser or by hand.

A complete, fictional example is in
[`examples/persona/`](../examples/persona/persona.yaml). The snippets below come
from it.

## Files

The persona lives in the `persona/` folder of your data folder (`data/persona/`
by default):

```
data/persona/
  persona.yaml        who you are
  preferences.yaml    what you are looking for
  skills.yaml         your skills
  experiences/
    acme.md           one file per experience
    globex.md
```

The first three files are required. `experiences/` may be empty or missing, and
only files ending in `.md` are read from it.

## Editing

**In the browser:** open <http://localhost:3000/persona>. Fill in the form, or
click **Start from the example**, and click **Save persona**. The example is only
loaded into the form until you save.

**By hand:** edit the files. They are read again each time they are used, so no
restart is needed. To start from the example, copy it from the repository folder
(this overwrites files of the same name):

```sh
mkdir -p data/persona
cp -R examples/persona/. data/persona/
```

With Docker Compose on Linux, `data/` belongs to the container's user, so you
need `sudo`, and the files must stay writable by user ID 1000.

Saving in the browser rewrites all the files:

- YAML comments and your own layout are lost. The text below the frontmatter of
  an experience file is kept.
- Experience files that are no longer in the form are deleted, after a copy of
  the folder is made in `data/backups/`.
- Link rows without both a label and a URL are dropped.

The form does not show everything: `evidence` of a skill, `approximate` of a
bullet and sensitive paths outside `contact` can only be set by hand. The form
keeps them when you save.

## Fields

All fields are required unless marked optional. Unknown fields are errors, so a
typo is reported instead of ignored. Every file has `schema_version: 1`.

### `persona.yaml`

```yaml
schema_version: 1
identity:
  name: Alex Sample
  headline: Full-stack developer
contact:
  email: alex@example.com
  phone: '+1 555 0100'
  address: 1 Sample Street, Exampleville
links:
  - label: Portfolio
    url: https://example.com/alex
languages: [pt, en]
target:
  role: Full-stack developer
  level: senior
sensitive_fields:
  - contact.email
  - contact.phone
  - contact.address
```

| Field | Value |
|---|---|
| `identity.name` | Text, not empty. |
| `identity.headline` | Text. |
| `contact` | A mapping (may be `{}`) with optional `email`, `phone`, `address` and `documents`, all text. |
| `links` | List of `label` and `url`, both text. May be `[]`. |
| `languages` | At least one of `pt`, `en`. |
| `target.role`, `target.level` | Text, not empty. |
| `sensitive_fields` | List of field paths, see [Sensitive fields](#sensitive-fields). May be `[]`. |

### `preferences.yaml`

```yaml
schema_version: 1
location: Exampleville
remote: any
level: [mid, senior]
blocklist: [intern]
allowlist: [developer, full-stack, backend]
weights:
  required_skills: 40
  desired_skills: 20
  seniority: 20
  domain: 10
  location: 10
```

| Field | Value | Effect |
|---|---|---|
| `location` | Text, may be empty. | A job that is not remote and has another location is discarded. |
| `remote` | `yes`, `no` or `any`. | `yes` discards jobs with a location that does not say remote; `no` discards remote jobs. |
| `level` | List of text. | A job whose title names only other levels is discarded. Recognized: `intern`, `junior`, `mid`, `senior`, `staff`, `principal`, `lead` (also `internship`, `estagiario`, `jr`, `pleno`, `sr`). Other words are ignored. |
| `blocklist` | List of words or phrases. | A job whose title contains one is discarded. |
| `allowlist` | List of words or phrases. | If not empty, a job title must contain at least one. |
| `weights` | `required_skills`, `desired_skills`, `seniority`, `domain`, `location`: whole numbers, 0 or more, adding up to 100. | Weight of each criterion in the match score. |

Title and location matching ignores case and accents and only matches whole
words.

### `skills.yaml`

```yaml
schema_version: 1
skills:
  - name: TypeScript
    level: 5
    evidence: [acme-api, globex-portal]
```

| Field | Value |
|---|---|
| `skills` | List, may be `[]`. |
| `name` | Text. |
| `level` | Whole number from 1 to 5. |
| `evidence` | List of bullet ids that show the skill. May be `[]`. Each id must exist in an experience file. |

### `experiences/<name>.md`

YAML between two `---` lines (the frontmatter), followed by any notes you like.
The notes are ignored: they are not validated, scored or sent anywhere.

Name the file with lowercase letters, digits and hyphens, starting with a letter
or digit (`acme.md`, `globex-2019-01.md`). Saving in the browser requires it.

```markdown
---
schema_version: 1
company: Acme Fictional Co.
role:
  pt: Pessoa desenvolvedora full-stack sênior
  en: Senior full-stack developer
period:
  start: 2022-03
  end: present
bullets:
  - id: acme-api
    tags: [typescript, api]
    text:
      pt: Reduzi em 40% o tempo de resposta da API de pedidos com TypeScript.
      en: Cut order API response time by 40% with TypeScript.
    metric: 40
    origin: user
    confirmed: true
---

Notes for yourself.
```

| Field | Value |
|---|---|
| `company` | Text. |
| `role` | `pt`, `en` or both. |
| `period.start` | `YYYY-MM`. |
| `period.end` | `YYYY-MM` or `present`. |
| `bullets` | List, may be `[]`. |

Each bullet:

| Field | Value |
|---|---|
| `id` | Text, not empty, unique across **all** experiences. `skills.yaml` refers to it. |
| `tags` | List of text, may be `[]`. |
| `text` | `pt`, `en` or both. |
| `metric` | The number behind the achievement, or `PENDING` if you do not have it yet. |
| `origin` | `user` if you wrote it, `ai` if an assistant drafted it. |
| `confirmed` | `true` or `false`: whether you checked that it is true. |
| `approximate` | Optional, `true` or `false`: the metric is an estimate. |

## What `origin`, `confirmed` and `metric` do today

A generated resume only uses bullets with `confirmed: true` and a `metric` other
than `PENDING`. `origin` is only a record of who wrote the bullet.

Match scoring does not filter on them: a bullet with `confirmed: false`,
`origin: ai` or `metric: PENDING` **is still sent to the LLM provider** and counts
as evidence in the match score. If you do not want a bullet to count there,
remove it.

In the browser, a new bullet starts as `origin: user`, unconfirmed, with its
metric pending. Changing `origin` does not change `confirmed`.

## Drafting with the assistant

On the persona page, paste an old resume or other text (up to 20,000 characters)
and click **Generate draft**. The assistant needs `LLM_BASE_URL` and `LLM_MODEL`,
and `PERSONA_AI_ASSIST_ENABLED` not set to `false`; otherwise it is shown as
unavailable. Restart the server after changing any of them.

Emails, phone numbers, documents and addresses that the app recognizes are
replaced with placeholders before the text is sent. The recognition is based on
patterns and on your saved contact fields, so it can miss some; names and the
rest of the text are sent as they are. If you have not accepted the privacy
notice for your provider, it is shown with the text to be sent, and nothing is
sent until you confirm.

The draft is added to the form and **nothing is saved** until you click
**Save persona**:

- Contact fields are filled only where empty.
- Experiences and bullets are added after yours. Each bullet has origin AI, is
  unconfirmed and has its metric pending.
- Skills are added, except those with a name you already have.

Review each item: edit it, tick **Confirmed** once you have checked that it is
true, or remove it. To use a bullet in a resume, also fill in its metric and
untick **Metric pending**. Unconfirmed items can be saved and reviewed later.

## Sensitive fields

`sensitive_fields` lists paths inside `persona.yaml`, with dots between the
parts: `contact.email`, `identity.name`, `links.0.url` (the first link). Those
fields are removed before the persona is sent to the LLM provider. In the
browser, tick **Sensitive** next to a contact field.

- Everything not listed is sent, contact details included.
- A listed path must exist in the file.
- Only `persona.yaml` can be marked. Preferences, experiences and skills are
  always sent whole.
- Removal is by path. The same value written elsewhere (a phone number inside a
  headline or a bullet) is still sent.

## Errors

The persona is checked as a whole. Each problem names the file, the field path
and the reason, and nothing is saved while there is one. The browser shows them
next to the fields; `curl http://127.0.0.1:3000/api/persona` returns them with
status 422:

```json
{
  "error": "invalid_persona",
  "issues": [
    {
      "file": "preferences.yaml",
      "path": "weights",
      "message": "must sum to 100, got 90"
    }
  ]
}
```

| Message | Meaning |
|---|---|
| `unknown field` | Typo, or a field that does not exist. |
| `file not found` | A required file is missing. |
| `must be YYYY-MM` / `must be YYYY-MM or present` | Wrong date format. |
| `must be a number or PENDING` | Wrong `metric`. |
| `needs at least one of pt, en` | Empty `role` or `text`. |
| `must sum to 100, got <total>` | Fix the weights. |
| `duplicate bullet id <id>` | Two bullets share an id. |
| `unknown bullet id <id>` | A skill's `evidence` names a bullet that does not exist. |
| `<path> is not in the file` | A sensitive path points at nothing. |

## Versions and migration

`schema_version` is `1`, the only version so far. Files from a newer version of
Hearthway are refused. When the format changes, older files will be upgraded when
they are loaded, after a copy of the folder is made in `data/backups/`.

Changing the persona marks earlier match scores as outdated.
