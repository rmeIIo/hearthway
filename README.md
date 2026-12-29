# Hearthway

An open-source, self-hosted job search funnel. You describe yourself once in a
persona, Hearthway collects jobs, scores how well each one matches, and tracks
your applications. It never applies for you: it takes you to the apply link.

It runs on your own machine, stores its data in one folder and has **no login of
its own**, so keep it on `localhost` or behind an authenticated proxy.

## Status

Heading towards 1.0. Resume generation, notifications, the AI persona assistant
and a documented public API are **not available yet**.

## Features

- Persona editor in the browser, stored as YAML and markdown files, with fields
  you can mark as never sent to the LLM. Includes a fictional example persona.
- Search profiles (keyword, location, remote, sources).
- Scheduled collection from LinkedIn's guest search: opt-in and best effort. It
  records title, company, location and link, without the description, so these
  jobs are not scored.
- Scheduled collection of remote jobs from Remotive's public API: opt-in, with
  descriptions.
- Manual job entry from a URL or pasted text.
- Deduplication and a pre-filter on title, level, remote and location.
- Match scoring with your own OpenAI-compatible LLM provider: a 0 to 100 score,
  a breakdown per criterion and the gaps. Applies to jobs with a description.
- Job list, job page with the apply link, funnel board with stage history, and a
  page of collection runs.

## Quick start

With Git and Docker Compose v2:

```sh
git clone https://github.com/rmeIIo/hearthway.git
cd hearthway
docker compose up -d --build
```

Then open <http://localhost:3000>. To set up the LLM provider and get your first
scored job, follow the [install guide](docs/install.md).

## Guides

- [Install guide](docs/install.md): Docker Compose or Node, configuration,
  backup and upgrades.
- [Persona guide](docs/persona-guide.md): the persona files, every field and what
  is sent to the LLM.
- [Connector guide](docs/connector-guide.md): add a job source.
- [Privacy policy](docs/privacy.md): what leaves your machine, what stays and
  what is logged.
- [Job sources](docs/sources.md): LinkedIn's limits and risks, and manual entry.
- [Traefik and Tinyauth recipe](docs/recipes/tinyauth.md): put a login in front
  of Hearthway to reach it over the internet.
- [Umbrel package](umbrel/hearthway/README.md): notes for testing the package in
  Umbrel's development mode. It is not in an app store.

## License

[MIT](LICENSE).
