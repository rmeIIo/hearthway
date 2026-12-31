# Privacy policy

Hearthway is software you run yourself. There is no Hearthway service, account or
central server, and the project receives nothing from your installation: the app
has **no telemetry**, analytics or update check.

This page describes what the app does with your data. It does not cover the
computer it runs on, a proxy you put in front of it, your LLM provider or the
job sites.

## What leaves your machine

The app makes outgoing requests in four cases only.

| When | Sent to | What is sent |
|---|---|---|
| A job is scored, after you [accept](#consent) | Your LLM provider (`LLM_BASE_URL`) | The model name, your API key if set, the scoring instructions, your persona and the job. |
| Scheduled collection, if you [turned a source on](sources.md) | The job source (LinkedIn or Remotive) | LinkedIn: the keyword, location and remote option of your search profile. Remotive: the keyword only. |
| You ask it to read a job URL you pasted | The site in that URL | A request for that page. |
| A scheduled collection finds jobs above the threshold, if you set a [notification URL](install.md#notifications) | Your webhook or ntfy server | Each job's title, company, location, score and apply link. The webhook also gets the threshold and the job's local ID. |

As with any web request, the other side also sees your IP address. Scheduled
LinkedIn collection sends a web browser's user-agent; other requests for job
pages identify themselves as `hearthway-connector`.

Opening an apply link is your browser visiting that site, like any other link.

### What the LLM provider receives

One request per job, made of:

- **Fixed instructions**, the same for everyone
  ([`src/match/prompt.ts`](../src/match/prompt.ts)).
- **Your persona**: `persona.yaml` without the fields marked sensitive, all of
  `preferences.yaml` (including your block and allow lists), all of
  `skills.yaml` and every experience, including bullets that are unconfirmed or
  have no metric yet. The notes under the frontmatter of an experience file are
  not sent.
- **The job**: title, company, location and description.

**Nothing is marked sensitive unless you mark it.** In a persona you start from
the blank form, your name, email, phone, address and documents are sent until you
tick **Sensitive** or list them in `sensitive_fields`. Removal is by field, so
the same value typed somewhere else is still sent. See
[Sensitive fields](persona-guide.md#sensitive-fields).

What the provider does with the request (storage, training, location) is set by
its own terms. Read them before you accept.

### A model on your own machine

`LLM_BASE_URL` can point to any OpenAI-compatible server, including one on your
computer or your network, such as `http://localhost:11434/v1`, and
`LLM_API_KEY` can be left empty. The persona and jobs then go only to that
server. Whether it forwards them elsewhere depends on how you set it up. With
Docker, see the [note on `localhost`](install.md#docker-compose).

## Consent

The app makes no call to the LLM provider until you accept the current
**provider address and model**. Without acceptance, jobs are saved but not
scored.

There is no screen for this yet. Accept through the API, as described in the
[install guide](install.md#first-run):

```sh
curl http://127.0.0.1:3000/api/llm/privacy          # provider and model
curl -X POST http://127.0.0.1:3000/api/llm/privacy  # accept
```

The first command shows the provider address (without credentials or query
string) and the model, not the content of a request; this page describes the
content. If you change `LLM_BASE_URL` or `LLM_MODEL`, you have to accept again.

There is no command to withdraw acceptance. To stop all LLM calls, remove
`LLM_BASE_URL` or `LLM_MODEL`, or set `LLM_DAILY_CALL_LIMIT=0`, and restart.

## What stays on your machine

Everything is stored in the data folder (`data/` by default):

- `persona/`: your persona, **including** the fields marked sensitive.
- `hearthway.db`: jobs, match scores and gaps, funnel history and notes, search
  profiles, collection runs, your acceptance, and a count of LLM and source
  calls.
- `backups/`: safety copies of the above, never deleted automatically.

Pre-filtering and deduplication happen locally. The files are **not encrypted**
and the app has no login, so protect the machine and your copies. To delete your
data, stop the app and delete the data folder, and any backups you made.

## Logs

The app writes JSON lines to standard output and error (with Docker,
`docker compose logs hearthway`). They contain:

- for each web request: method, path without the query string, status and
  duration;
- for each LLM call: purpose, model, status, duration and token counts;
- for each collection run: source, status and number of jobs;
- startup messages, warnings and errors.

Prompts, LLM answers and request bodies are not logged on purpose. Error messages
are logged as they are and can include file paths, field names or bullet ids from
your persona. Your API key and the values of secret-looking names in the secrets
file are replaced with `[redacted]`. Check logs before you share them.
