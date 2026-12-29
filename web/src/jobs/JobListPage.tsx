import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  apiFetch,
  getReprocessEstimate,
  type ReprocessEstimate,
} from '../api/client';
import type { Stage } from '../funnel/FunnelPage';
import { t } from '../i18n';
import { ReprocessDialog } from './ReprocessDialog';

interface Job {
  id: number;
  title: string | null;
  company: string | null;
  stage: Stage;
  source_id: string | null;
  score: number | null;
  discard_reason: string | null;
  first_seen: string | null;
}

interface JobList {
  stages: Stage[];
  sources: { id: string }[];
  threshold: number;
  jobs: Job[];
}

const stageName = (stage: Stage) => t(`funnel.stage.${stage}`);

export function JobListPage() {
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState<JobList>();
  const [failed, setFailed] = useState(false);
  const [estimate, setEstimate] = useState<ReprocessEstimate>();
  const [reprocessing, setReprocessing] = useState(false);
  // Bumped when the reprocess dialog closes, to fetch scores and count again.
  const [version, setVersion] = useState(0);
  const query = params.toString();

  useEffect(() => {
    let current = true;
    getReprocessEstimate().then(
      (next) => current && setEstimate(next),
      // The notice is optional: the list works without it.
      () => current && setEstimate(undefined),
    );
    return () => {
      current = false;
    };
  }, [version]);

  useEffect(() => {
    // A slow answer to an earlier filter must not replace the current one.
    let current = true;
    apiFetch<JobList>(query ? `/jobs?${query}` : '/jobs').then(
      (next) => {
        if (!current) return;
        setList(next);
        setFailed(false);
      },
      () => {
        if (!current) return;
        setList(undefined);
        setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [query, version]);

  const filter = (
    name: 'stage' | 'source',
    all: string,
    options: { value: string; label: string }[],
  ) => (
    <div className="field">
      <label htmlFor={`jobs-${name}`}>{t(`jobs.list.${name}`)}</label>
      <select
        id={`jobs-${name}`}
        value={params.get(name) ?? ''}
        onChange={(event) => {
          const next = new URLSearchParams(params);
          if (event.target.value) next.set(name, event.target.value);
          else next.delete(name);
          setParams(next);
        }}
      >
        <option value="">{all}</option>
        {options.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <>
      <h1>{t('page.jobs.title')}</h1>
      {failed && (
        <p className="error" role="alert">
          {t('jobs.list.error')}
        </p>
      )}
      {estimate?.configured && estimate.calls > 0 && (
        <div className="actions outdated">
          <p>
            {estimate.calls === 1
              ? t('reprocess.outdated.one')
              : t('reprocess.outdated').replace('{n}', String(estimate.calls))}
          </p>
          <button type="button" onClick={() => setReprocessing(true)}>
            {t('reprocess.open')}
          </button>
        </div>
      )}
      {reprocessing && estimate && (
        <ReprocessDialog
          initial={estimate}
          onClose={() => {
            setReprocessing(false);
            setVersion((v) => v + 1);
          }}
        />
      )}
      {list && (
        <>
          <div className="filters">
            {filter(
              'stage',
              t('jobs.list.allStages'),
              list.stages.map((s) => ({ value: s, label: stageName(s) })),
            )}
            {filter(
              'source',
              t('jobs.list.allSources'),
              list.sources.map((s) => ({ value: s.id, label: s.id })),
            )}
          </div>
          {list.jobs.length === 0 ? (
            <p>{t('jobs.list.empty')}</p>
          ) : (
            <div className="table-scroll">
              <table className="job-table">
                <thead>
                  <tr>
                    <th scope="col">{t('jobs.list.title')}</th>
                    <th scope="col">{t('jobs.list.company')}</th>
                    <th scope="col">{t('jobs.list.stage')}</th>
                    <th scope="col">{t('jobs.list.source')}</th>
                    <th scope="col">{t('jobs.list.match')}</th>
                    <th scope="col">{t('jobs.list.date')}</th>
                    <th scope="col">{t('jobs.list.reason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.jobs.map((job) => {
                    const strong =
                      job.score !== null && job.score >= list.threshold;
                    return (
                      <tr
                        key={job.id}
                        className={strong ? 'highlight' : undefined}
                      >
                        <td>
                          <Link to={`/jobs/${job.id}`}>{job.title}</Link>
                        </td>
                        <td>{job.company}</td>
                        <td>{stageName(job.stage)}</td>
                        <td>{job.source_id}</td>
                        <td>
                          {job.score}
                          {strong && (
                            <strong> {t('jobs.list.highlight')}</strong>
                          )}
                        </td>
                        <td>{job.first_seen?.slice(0, 10)}</td>
                        <td>{job.discard_reason}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
