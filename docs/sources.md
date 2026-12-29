# Job sources

Where Hearthway gets jobs from, and what you should know before turning a source
on. You are responsible for following the terms of the sites you use.

There are two ways to add jobs:

- **Manual entry**: paste a job URL or its text. Always available.
- **Scheduled collection**: today from **LinkedIn only**. Other sources are not
  available yet. To add one, see the [connector guide](connector-guide.md).

Hearthway is not affiliated with or endorsed by LinkedIn or any other job site.

## LinkedIn (best effort)

Hearthway reads the public job search that LinkedIn shows to visitors who are not
signed in.

- **No login and no account actions.** It never asks for your LinkedIn
  credentials, sends no cookies, and does not apply, message or connect.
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
| Time between searches | At least 20 seconds. |
| Searches per day (UTC) | At most 50, retries included. |

The limits cover all your search profiles and survive restarts. A search over a
limit is skipped, not queued: the **Runs** page shows `min-interval` or
`daily-limit`. So with several LinkedIn profiles, one that comes less than 20
seconds after the previous search is skipped in that run.

### When LinkedIn blocks

If LinkedIn answers with HTTP 403, 429 or 999, Hearthway does not retry and makes
no more calls to LinkedIn in that run. The run shows the error, and collection
resumes on the next scheduled run.

A sign-in page returned as a normal answer (HTTP 200) is handled as an ordinary
failure instead: the search is tried up to 3 times, at least 20 seconds apart,
and each try counts towards the daily limit.

If blocks keep happening, turn the source off and use manual entry.
