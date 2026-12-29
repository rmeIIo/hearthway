# Install guide

Two ways to run Hearthway on your own computer: [Docker Compose](#docker-compose)
or [Node](#node). Then follow [First run](#first-run).

Hearthway has **no login**. Both setups below are reachable only from the same
machine. To reach it from elsewhere, put an authenticated proxy in front, for
example with the [Traefik and Tinyauth recipe](recipes/tinyauth.md). On an
Umbrel device, install from the [Umbrel community app store](#umbrel) instead.

## Umbrel

1. In umbrelOS, open the **App Store**, then its menu, and choose
   **Community App Stores**.
2. Paste `https://github.com/rmeIIo/hearthway-umbrel-store` and click **Add**.
3. Open the Hearthway store and install Hearthway.

The app sits behind your Umbrel login, and umbrelOS offers each new release as an
app update. Uninstalling deletes the app data. The package passes no LLM or
source settings to the app, so match scoring and LinkedIn collection are off.

The [Umbrel notes](../umbrel/hearthway/README.md) cover releases, failures and
development mode.

## Docker Compose

You need Git and Docker with Docker Compose v2.

```sh
git clone https://github.com/rmeIIo/hearthway.git
cd hearthway
```

Optionally create a file named `.env` in this folder with your settings (see
[Configuration](#configuration)). For an LLM provider:

```sh
LLM_BASE_URL=https://llm.example.com/v1
LLM_API_KEY=replace-me
LLM_MODEL=model-name
```

Then build and start:

```sh
docker compose up -d --build
```

Open <http://localhost:3000>. `docker compose logs hearthway` shows the logs and
`docker compose down` stops the app, keeping your data.

Notes for this setup:

- `docker-compose.yml` sets `HEARTHWAY_HOST` and `HEARTHWAY_BEHIND_AUTH_PROXY`
  itself and publishes the port on `127.0.0.1` only. Do not publish it wider.
- Leave `HEARTHWAY_PORT` and `HEARTHWAY_DATA_DIR` unset: the port mapping and the
  volume expect the defaults.
- Inside the container, `localhost` is the container. A model server running on
  your computer (such as Ollama) is not reachable as `localhost`; with Docker
  Desktop use `http://host.docker.internal:11434/v1`.

## Node

You need Git and Node.js 22.13 or newer.

```sh
git clone https://github.com/rmeIIo/hearthway.git
cd hearthway
npm ci
npm run build
npm start
```

Open <http://localhost:3000>. Run `npm start` from the repository folder: by
default data goes to `./data` under the current directory.

Hearthway does not read a `.env` file by itself. Pass settings as environment
variables:

```sh
LLM_BASE_URL=http://localhost:11434/v1 LLM_MODEL=model-name npm start
```

or keep them in a [secrets file](#secrets-file).

## Configuration

Every setting is an environment variable and every one is optional. An empty
value counts as unset.

| Variable | Default | Meaning |
|---|---|---|
| `HEARTHWAY_HOST` | `127.0.0.1` | Address to listen on. |
| `HEARTHWAY_PORT` | `3000` | Port, 1 to 65535. |
| `HEARTHWAY_DATA_DIR` | `data` | Folder for all your data. |
| `HEARTHWAY_BEHIND_AUTH_PROXY` | `false` | Required to listen on anything other than `127.0.0.1`, `::1` or `localhost`. It adds no authentication: it states that an authenticated proxy is in front. |
| `HEARTHWAY_ALLOWED_HOSTS` | empty (Compose: `localhost`) | Comma-separated host names, without port, that the API answers to. Loopback names always pass. If empty while behind a proxy, the check is off. |
| `HEARTHWAY_SECRETS_FILE` | empty | Path of a [secrets file](#secrets-file). |
| `LLM_BASE_URL` | empty | Base `http(s)` URL of an OpenAI-compatible API. `/chat/completions` is appended. |
| `LLM_API_KEY` | empty | **Secret.** Sent as a bearer token. Leave empty if your provider needs none. |
| `LLM_MODEL` | empty | Model name. Matching needs both this and `LLM_BASE_URL`. |
| `LLM_DAILY_CALL_LIMIT` | `200` | LLM calls per day (UTC). `0` blocks all calls. |
| `MATCH_THRESHOLD` | `70` | 0 to 100. Scores at or above it are highlighted in the job list. |
| `MATCH_REQUIRED_GAP_CEILING` | `70` | 0 to 100. Highest score for a job with a missing required skill. |
| `SOURCE_LINKEDIN_ENABLED` | `false` | `true` turns on LinkedIn collection (guest search, best effort: it can change or block at any time). |
| `SOURCE_REMOTIVE_ENABLED` | `false` | `true` turns on Remotive collection (public API, remote jobs only; see the [limits and attribution](sources.md#remotive)). |
| `COLLECTION_SCHEDULE` | `0 8,13,18 * * 1-5; 0 12 * * 0,6` | When to collect: 5-field cron expressions separated by `;`, numbers only, in the process time zone. |
| `PERSONA_AI_ASSIST_ENABLED` | `true` | `false` turns off the [persona assistant](persona-guide.md#drafting-with-the-assistant), which drafts persona items from a pasted text. It also needs `LLM_BASE_URL` and `LLM_MODEL`. |
| `NOTIFY_WEBHOOK_URL` | empty | **Secret** if the URL holds a token. Receives the [job summary](#notifications) as a JSON `POST`. |
| `NOTIFY_NTFY_URL` | empty | **Secret.** ntfy topic URL; receives the [job summary](#notifications) as text. |

Any `SOURCE_<NAME>_ENABLED` variable must be `true` or `false`; LinkedIn and
Remotive are the only sources available today. A Docker container runs in UTC
unless you set the standard `TZ` variable, for example `TZ=Europe/Lisbon`.

### Notifications

After each scheduled collection, Hearthway sends one summary of the jobs first
found in that run whose score is at least `MATCH_THRESHOLD`: title, company,
location, score and apply link. Your persona and resume are never included. With
no such job, nothing is sent. A failed send is logged and not retried.

### Secrets file

Set `HEARTHWAY_SECRETS_FILE` to the path of a text file with one `NAME=value` per
line, for any variable above except `HEARTHWAY_SECRETS_FILE` itself:

```sh
# Lines starting with # are ignored.
LLM_API_KEY=replace-me
```

One pair of surrounding quotes is removed. Do not write `export` or put a comment
after a value. A non-empty environment variable wins over the file. Keep the file
out of Git and readable only by you. With Docker, the path is inside the
container, so mount the file there, and make it readable by user ID 1000.

### Startup errors

An invalid setting stops the app with a `config.invalid` log line:

| Message | Fix |
|---|---|
| `Refusing to listen on <host>: Hearthway has no login. …` | Listen on `127.0.0.1`, or set `HEARTHWAY_BEHIND_AUTH_PROXY=true` behind an authenticated proxy. |
| `<NAME> must be true or false` | Use exactly `true` or `false`. |
| `<NAME> must be an integer between <min> and <max>` | Use a whole number in that range. |
| `<NAME> must be a valid http(s) URL` | Include `http://` or `https://`. |
| `COLLECTION_SCHEDULE is not a valid cron expression` | See the format above. |
| `Cannot read HEARTHWAY_SECRETS_FILE: <path>` | Check the path and permissions. |

## First run

Do these in order: a job is scored when it is added, so the provider, persona and
consent must be in place first.

1. **Persona.** Open <http://localhost:3000/persona>. Fill in the form, or click
   **Start from the example** (a fictional person), adapt it and click
   **Save persona**. The [persona guide](persona-guide.md) explains every field.

2. **Privacy consent** (needed only for scoring). Nothing is sent to the LLM
   provider until you accept. Each scoring request sends your persona, without
   the fields marked sensitive, and the job's title, company, location and
   description; see the [privacy policy](privacy.md). The persona
   assistant asks for it on screen; to accept without using the assistant, run
   from a terminal on the same machine:

   ```sh
   # Shows the provider and model that would be used:
   curl http://127.0.0.1:3000/api/llm/privacy
   # Accepts:
   curl -X POST http://127.0.0.1:3000/api/llm/privacy
   ```

   Changing `LLM_BASE_URL` or `LLM_MODEL` requires accepting again.

3. **First job.** Open <http://localhost:3000/jobs/new> and paste a job URL or
   its text. Check the details and save. The pre-filter may discard it, according
   to your preferences, and tells you why. Otherwise it is scored and appears in
   the job list.

4. **Collection** (optional). Set `SOURCE_LINKEDIN_ENABLED=true` or
   `SOURCE_REMOTIVE_ENABLED=true`, restart the app (with Compose,
   `docker compose up -d`), and create a profile under **Search profiles** with
   `linkedin` or `remotive` in **Sources**. It runs on the next scheduled time.
   Read the [sources notice](sources.md) first.

## API

The running app describes its REST API in OpenAPI 3.1 at
<http://localhost:3000/api/openapi.json>, for integrations such as n8n.

## Data and backup

Everything is in the data folder (`./data` by default, also with Compose): the
database `hearthway.db`, your persona in `persona/` and safety copies in
`backups/`. API keys are not stored there, unless you put your secrets file in
it.

To back up, stop the app and copy the whole folder. With Compose:

```sh
docker compose stop
sudo cp -a data ../hearthway-data-backup
docker compose start
```

On Linux the folder belongs to the container's user, hence `sudo`. To restore,
stop the app and put the copy back in place of the folder.

Before upgrading the database format, the app copies the data folder to
`data/backups/pre-v<old>-to-v<new>-<time>`. Old copies are never deleted
automatically, and they do not replace your own backup.

## Upgrading

Back up, then:

```sh
git pull
docker compose up -d --build   # Docker Compose
```

With Node, run `git pull`, `npm ci`, `npm run build` and `npm start`. An older
version refuses to open a database upgraded by a newer one, so to go back,
restore the backup too.
