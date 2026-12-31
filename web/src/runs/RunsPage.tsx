import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { Alert } from '../forms/Alert';
import { t, type MessageKey } from '../i18n';
import {
  listRuns,
  type RunRow,
  type RunSource,
  type RunsResponse,
  startRun,
} from './api';

const date = (iso: string) => new Date(iso).toLocaleString();

const end = (run: RunRow) => {
  if (run.finished_at) return date(run.finished_at);
  return t(run.interrupted ? 'runs.interrupted' : 'runs.running');
};

// A limit hit on a retry leaves `skipped` on a failed entry: it is a failure.
const statusOf = (s: RunSource) =>
  s.status !== 'failed' && s.skipped ? 'skipped' : s.status;

// A source has one entry per profile: count it once, as `by_source` does.
const count = (entries: RunSource[]) =>
  new Set(entries.map((s) => s.source_id)).size;

const headers = (keys: MessageKey[]) => (
  <thead>
    <tr>
      {keys.map((key) => (
        <th key={key} scope="col">
          {t(key)}
        </th>
      ))}
    </tr>
  </thead>
);

function SourceList({ sources }: { sources: RunSource[] }) {
  return (
    <ul>
      {sources.map((s) => (
        <li key={`${s.profile_id}-${s.source_id}`}>
          <strong>{s.source_id}</strong> ({t('runs.profile')} {s.profile_id}):{' '}
          {t(`runs.${statusOf(s)}`)}
          {s.skipped && ` (${s.skipped})`}.{' '}
          {s.skippedProfiles &&
            `${t(
              s.skippedProfiles === 1
                ? 'runs.skippedProfiles.one'
                : 'runs.skippedProfiles',
            ).replace('{n}', String(s.skippedProfiles))}. `}
          {(['found', 'new', 'duplicates', 'discarded', 'approved'] as const)
            .map((key) => `${t(`runs.${key}`)} ${s[key]}`)
            .join(', ')}
          {s.error && <p className="error run-error">{s.error}</p>}
        </li>
      ))}
    </ul>
  );
}

export function RunsPage() {
  const [data, setData] = useState<RunsResponse>();
  const [failed, setFailed] = useState(false);

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<MessageKey>();

  const load = () =>
    listRuns().then(
      (response) => {
        setData(response);
        setFailed(false);
      },
      () => setFailed(true),
    );

  // An interrupted run never finishes: it must not lock the button.
  const latest = data?.runs[0];
  const running = latest?.finished_at === null && !latest.interrupted;

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [running]);

  async function runNow() {
    setBusy(true);
    setMessage(undefined);
    try {
      await startRun();
      setMessage('runs.started');
    } catch (error) {
      const conflict = error instanceof ApiError && error.status === 409;
      setMessage(conflict ? 'runs.alreadyRunning' : 'runs.startError');
    }
    await load();
    setBusy(false);
  }

  return (
    <>
      <h1>{t('page.runs.title')}</h1>
      <button type="button" disabled={busy || running} onClick={runNow}>
        {t('runs.runNow')}
      </button>
      {message === 'runs.started' ? (
        <p role="status">{t(message)}</p>
      ) : (
        <Alert message={message && t(message)} />
      )}
      <Alert message={failed ? t('runs.loadError') : undefined} />
      {!data ? (
        !failed && <p>{t('runs.loading')}</p>
      ) : data.runs.length === 0 ? (
        <p>{t('runs.empty')}</p>
      ) : (
        <>
          <div className="table-scroll">
            <table className="job-table">
              {headers([
                'runs.start',
                'runs.end',
                'runs.sources',
                'runs.failed',
                'runs.skipped',
                'runs.error',
              ])}
              <tbody>
                {data.runs.map((run) => {
                  const errors = count(
                    run.sources.filter((s) => s.status === 'failed'),
                  );
                  const skipped = count(
                    run.sources.filter((s) => statusOf(s) === 'skipped'),
                  );
                  return (
                    <tr key={run.id}>
                      <td>{date(run.started_at)}</td>
                      <td>{end(run)}</td>
                      <td>
                        {run.sources.length === 0 ? (
                          0
                        ) : (
                          <details>
                            <summary>
                              {t('runs.details')} ({count(run.sources)})
                            </summary>
                            <SourceList sources={run.sources} />
                          </details>
                        )}
                      </td>
                      <td className={errors ? 'error' : undefined}>{errors}</td>
                      <td>{skipped}</td>
                      <td className="error run-error">{run.error}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <h2 id="runs-by-source">{t('runs.bySource')}</h2>
          <div className="table-scroll">
            <table className="job-table" aria-labelledby="runs-by-source">
              {headers([
                'runs.source',
                'runs.runs',
                'runs.errors',
                'runs.skipped',
              ])}
              <tbody>
                {data.by_source.map((source) => (
                  <tr key={source.source_id}>
                    <td>{source.source_id}</td>
                    <td>{source.runs}</td>
                    <td className={source.failed ? 'error' : undefined}>
                      {source.failed}
                    </td>
                    <td>{source.skipped}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
