import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { apiFetch, ApiError } from '../api/client';
import type { Stage } from '../funnel/FunnelPage';
import { t, type MessageKey } from '../i18n';
import { ResumeReview } from './ResumeReview';

type Criterion =
  'required_skills' | 'desired_skills' | 'seniority' | 'domain' | 'location';

type Scores = Record<Criterion, number>;

interface JobDetail {
  threshold: number;
  job: {
    title: string | null;
    company: string | null;
    location: string | null;
    stage: Stage;
    source_id: string | null;
    description: string | null;
    apply_url: string | null;
    discard_reason: string | null;
    first_seen: string | null;
  };
  match: {
    score: number;
    breakdown: {
      criteria: Scores;
      weights: Scores;
      contributions: Scores;
      ceiling: number;
      capped: boolean;
    };
    gaps: { requirement: string; reason: string }[];
    model: string;
    created_at: string;
  } | null;
}

// Stored URLs come from job sites: never link a javascript: or data: one.
const isWebUrl = (url: string) =>
  URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol);

function Match({ match, threshold }: JobDetail) {
  if (!match) return <p>{t('jobs.detail.notScored')}</p>;
  const { criteria, weights, contributions, ceiling, capped } = match.breakdown;
  return (
    <>
      <p>
        {t('jobs.list.match')}: {match.score}
        {match.score >= threshold && (
          <strong> {t('jobs.list.highlight')}</strong>
        )}
      </p>
      {capped && (
        <p>{t('jobs.detail.capped').replace('{ceiling}', String(ceiling))}</p>
      )}
      <div className="table-scroll">
        <table className="job-table">
          <thead>
            <tr>
              <th scope="col">{t('jobs.detail.criterion')}</th>
              <th scope="col">{t('jobs.detail.score')}</th>
              <th scope="col">{t('jobs.detail.weight')}</th>
              <th scope="col">{t('jobs.detail.contribution')}</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(criteria) as Criterion[]).map((key) => (
              <tr key={key}>
                <th scope="row">{t(`persona.weight.${key}`)}</th>
                <td>{criteria[key]}</td>
                <td>{weights[key]}</td>
                <td>{contributions[key]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h2>{t('jobs.detail.gaps')}</h2>
      {match.gaps.length === 0 ? (
        <p>{t('jobs.detail.noGaps')}</p>
      ) : (
        <ul>
          {match.gaps.map((gap, index) => (
            <li key={index}>
              <p>
                {/* A function, so "$&" in a requirement stays literal. */}
                {t('jobs.detail.gap').replace(
                  '{requirement}',
                  () => gap.requirement,
                )}
              </p>
              <p>{gap.reason}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function JobPage() {
  const { id = '' } = useParams();
  const [loaded, setLoaded] = useState<{
    id: string;
    detail?: JobDetail;
    error?: MessageKey;
  }>();

  useEffect(() => {
    let current = true;
    apiFetch<JobDetail>(`/jobs/${encodeURIComponent(id)}`).then(
      (detail) => {
        if (current) setLoaded({ id, detail });
      },
      (error: unknown) => {
        const missing = error instanceof ApiError && error.status === 404;
        if (!current) return;
        setLoaded({
          id,
          error: missing ? 'jobs.detail.notFound' : 'jobs.detail.error',
        });
      },
    );
    return () => {
      current = false;
    };
  }, [id]);

  // An answer for another id is still loading as far as this page goes.
  if (loaded?.id !== id) return <p>{t('jobs.detail.loading')}</p>;
  if (!loaded.detail) {
    return (
      <p className="error" role="alert">
        {t(loaded.error!)}
      </p>
    );
  }

  const { job } = loaded.detail;
  const fields: [MessageKey, string | null | undefined][] = [
    ['jobs.list.company', job.company],
    ['jobs.new.location', job.location],
    ['jobs.list.stage', t(`funnel.stage.${job.stage}`)],
    ['jobs.list.source', job.source_id],
    ['jobs.list.date', job.first_seen?.slice(0, 10)],
    ['jobs.list.reason', job.discard_reason],
  ];

  return (
    <>
      <h1>{job.title}</h1>
      <dl>
        {fields.map(
          ([label, value]) =>
            value && (
              <div key={label}>
                <dt>{t(label)}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      {job.apply_url && isWebUrl(job.apply_url) && (
        <a
          className="primary"
          href={job.apply_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('jobs.detail.apply')}
        </a>
      )}
      <h2>{t('jobs.new.description')}</h2>
      <p className="job-description">{job.description}</p>
      <h2>{t('jobs.list.match')}</h2>
      <Match {...loaded.detail} />
      <ResumeReview key={id} jobId={id} />
    </>
  );
}
