import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../api/client';
import { t, type MessageKey } from '../i18n';
import {
  createPdf,
  generateResume,
  getResume,
  saveResume,
  type Resume,
  type SkipReason,
} from './resumeApi';

function toError(error: unknown, fallback: MessageKey): MessageKey {
  const body = (error instanceof ApiError ? error.body : undefined) as
    { error?: string; reason?: SkipReason } | undefined;
  if (body?.error === 'no_provider') return 'resume.skipped.no-provider';
  if (body?.error === 'pdf_not_configured') return 'resume.error.noRenderer';
  return body?.reason ? `resume.skipped.${body.reason}` : fallback;
}

/** Mount with `key={jobId}`: the state belongs to one job. */
export function ResumeReview({ jobId }: { jobId: string }) {
  // Undefined while loading, null when the job has no resume.
  const [resume, setResume] = useState<Resume | null>();
  const [error, setError] = useState<MessageKey>();
  const [busy, setBusy] = useState(false);
  const [accept, setAccept] = useState(false);
  const [hasPdf, setHasPdf] = useState(false);

  const load = useCallback(
    () =>
      getResume(jobId).then((loaded) => {
        setResume(loaded);
        setAccept(loaded?.style_accepted ?? false);
      }),
    [jobId],
  );

  useEffect(() => {
    load().catch(() => setError('resume.error.load'));
  }, [load]);

  async function run(action: () => Promise<void>, fallback: MessageKey) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      setError(toError(failure, fallback));
    } finally {
      setBusy(false);
    }
  }

  const generate = () =>
    run(async () => {
      await generateResume(jobId);
      await load();
    }, 'resume.error.generate');

  // Only style issues can be accepted.
  const styleOnly =
    !!resume?.issues.length &&
    resume.issues.every((issue) => issue.kind === 'style');

  function save(event: FormEvent<HTMLFormElement>, current: Resume) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const texts = Object.fromEntries(
      current.content.bullets.map(({ bulletId }) => [
        bulletId,
        String(data.get(bulletId)),
      ]),
    );
    void run(async () => {
      const result = await saveResume(
        current.id,
        texts,
        (styleOnly && accept) || undefined,
      );
      // Saving deletes the PDF on the server.
      setHasPdf(false);
      setResume({ ...current, ...result });
    }, 'resume.error.save');
  }

  return (
    <>
      <h2>{t('resume.title')}</h2>
      {error && (
        <p className="error" role="alert">
          {t(error)}
        </p>
      )}
      {resume === undefined && !error && <p>{t('jobs.detail.loading')}</p>}
      {resume === null && (
        <button type="button" disabled={busy} onClick={() => void generate()}>
          {t('resume.generate')}
        </button>
      )}
      {resume && (
        <>
          <p>{t(`resume.state.${resume.state}`)}</p>
          <form onSubmit={(event) => save(event, resume)}>
            {resume.content.bullets.map(({ bulletId, text }) => (
              <div className="field" key={bulletId}>
                <label htmlFor={`resume-${bulletId}`}>
                  {t('persona.bullet')} {bulletId}
                </label>
                <textarea
                  id={`resume-${bulletId}`}
                  name={bulletId}
                  rows={3}
                  required
                  defaultValue={text}
                  // An edited text needs its warnings accepted again.
                  onChange={() => setAccept(false)}
                />
              </div>
            ))}
            {resume.issues.length > 0 && (
              <>
                <h3>{t('resume.issues')}</h3>
                <ul>
                  {resume.issues.map((issue, index) => (
                    <li key={index}>
                      <strong>
                        {t(
                          issue.kind === 'style'
                            ? 'resume.issue.style'
                            : 'resume.issue.fact',
                        )}
                      </strong>{' '}
                      {issue.bulletId && `${issue.bulletId}: `}
                      {issue.message}
                    </li>
                  ))}
                </ul>
              </>
            )}
            {styleOnly && (
              <label>
                <input
                  type="checkbox"
                  checked={accept}
                  onChange={(event) => setAccept(event.target.checked)}
                />
                {t('resume.accept')}
              </label>
            )}
            <button type="submit" disabled={busy}>
              {t('resume.save')}
            </button>
          </form>
          {resume.state === 'ready for review' &&
            (hasPdf ? (
              <a
                className="primary"
                href={`/api/resumes/${resume.id}/pdf`}
                download
              >
                {t('resume.download')}
              </a>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await createPdf(resume.id);
                    setHasPdf(true);
                  }, 'resume.error.pdf')
                }
              >
                {t('resume.createPdf')}
              </button>
            ))}
        </>
      )}
    </>
  );
}
