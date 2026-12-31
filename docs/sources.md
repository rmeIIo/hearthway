# Job sources

Where Hearthway gets jobs from, and what you should know before turning a source
on. You are responsible for following the terms of the sites you use.

There are two ways to add jobs:

- **Manual entry**: paste a job URL or its text. Always available.
- **Scheduled collection**: from **LinkedIn** and **Remotive**. To add a source,
  see the [connector guide](connector-guide.md).

Hearthway is not affiliated with or endorsed by LinkedIn, Remotive or any other
job site.

## LinkedIn (best effort)

Hearthway reads the public job search that LinkedIn shows to visitors who are not
signed in.

- **No login and no account actions.** It never asks for your LinkedIn
  credentials, sends no cookies, and does not apply, message or connect.
- **Searches identify themselves as a web browser.** They send a browser
  user-agent, not `hearthway-connector`.
- **It can change or block at any time.** This is not an official API. A change
  in the page or a block can stop collection until Hearthway is updated, or for
  as long as LinkedIn decides.
- **LinkedIn's terms of use restrict automated collection.** Read them and decide
  whether to use this source; the risk is yours.

It records the title, company, location and link of each job on the first page of
results. It does not fetch descriptions, so these jobs are not scored.

### Turning it on and off

It is **off by default**. To turn it on, set `SOURCE_LINKEDIN_ENABLED=true`,
restart and add `linkedin` to the **Sources** of a search profile. To turn it
off, set the variable to `false` (or remove it) and restart. Jobs already
collected are kept.

This switch covers scheduled collection only. If you paste a LinkedIn URL in
manual entry and ask the app to read it, it requests that page.

### Limits

| Limit | Value |
|---|---|
| Time between searches | At least 60 seconds. |
| Searches per day (UTC) | At most 30, retries included. |
| Searches per run | At most 5, retries included. |

The limits cover all your search profiles; the time between searches and the
daily limit survive restarts. A run waits out the time between searches and stops
at 5, so your LinkedIn profiles are searched over several runs: 27 profiles need
at least 6. Profiles whose last successful search is the oldest go first, so
those left out of a run lead the next one. A job is marked as possibly closed
only after it is missing from 3 full rounds of all your profiles; one that shows
up again is reopened in that same run.

On the **Runs** page, the profiles left once a run reaches its limit show as one
LinkedIn line, skipped with `run-limit` and the number of profiles skipped. Past
the daily limit, searches are skipped with `daily-limit`.

### When LinkedIn blocks

If LinkedIn answers with HTTP 403, 429 or 999, Hearthway does not retry and makes
no more calls to LinkedIn for the time its `Retry-After` header asks, in seconds.
Without one, the pause grows with each block in a row: 1 hour, then 4, 12 and 24
hours, the most it gets. A successful search starts the count over.

The search that was blocked shows the error. The other profiles, in that run and
in later ones during the pause, show as one line per run, skipped with `blocked`
and the number of profiles skipped.

A sign-in page returned as a normal answer (HTTP 200) is handled as an ordinary
failure instead: the search is tried up to 3 times, at least 60 seconds apart,
and each try counts towards the daily and per-run limits. It does not start a
pause.

If blocks keep happening, turn the source off and use manual entry.

## Remotive

Hearthway reads Remotive's
[public API](https://github.com/remotive-com/remote-jobs-api), with no login or
key.

- **Remote jobs only.** The location and remote options of a search profile are
  ignored; only the keyword is sent.
- **Listings are delayed by 24 hours.**
- **Attribution is required.** Remotive asks you to link back to the job URL on
  Remotive and to name [Remotive](https://remotive.com) as the source, or it may
  end API access. Do not submit these jobs to other job sites, and do not use
  them to collect sign-ups. The app keeps the Remotive link as the apply link but
  does not display the source credit, so add it if you share these jobs.

It records the title, company, location, link and description of each job, so
these jobs can be scored.

### Turning it on and off

It is **off by default**. To turn it on, set `SOURCE_REMOTIVE_ENABLED=true`,
restart and add `remotive` to the **Sources** of a search profile. To turn it
off, set the variable to `false` (or remove it) and restart. Jobs already
collected are kept.

### Limits

| Limit | Value |
|---|---|
| Time between searches | At least 60 seconds. |
| Searches per day (UTC) | At most 4, retries included. |

The limits cover all your search profiles and survive restarts. A search over a
limit is skipped, not queued: the **Runs** page shows `min-interval` or
`daily-limit`. So with several Remotive profiles, only the first one usually runs
in each collection, and four searches a day are shared by all of them.

If Remotive answers with HTTP 403 or 429, Hearthway does not retry and pauses
Remotive the same way as [LinkedIn](#when-linkedin-blocks).
