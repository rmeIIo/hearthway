import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ApiError,
  createManualJob,
  extractJob,
  type ManualJob,
  type ManualJobResult,
} from '../api/client';
import { Alert } from '../forms/Alert';
import { TextField } from '../forms/TextField';
import { t, type MessageKey } from '../i18n';

type Errors = Record<string, string>;

// Anything else, including other schemes, is taken as the job text.
const SINGLE_URL = /^https?:\/\/\S+$/i;

// Changing step removes the focused button, so focus must move. Module-level:
// a stable ref only runs on mount and unmount.
const focusOnMount = (element: HTMLElement | null) => element?.focus();
const focusTextarea = (form: HTMLFormElement | null) =>
  form?.querySelector('textarea')?.focus();

function toErrors(error: unknown, fallback: MessageKey): Errors {
  if (!(error instanceof ApiError)) return { body: t(fallback) };
  if (error.status === 422) return { body: t('jobs.new.error.unreadable') };
  if (error.status === 409) return { body: t('jobs.new.error.persona') };
  const fields = (
    error.body as { fields?: { field: string; message: string }[] } | undefined
  )?.fields;
  if (!fields?.length) return { body: t(fallback) };
  return Object.fromEntries(fields.map((f) => [f.field, f.message]));
}

export function ManualJobPage() {
  const [input, setInput] = useState('');
  const [draft, setDraft] = useState<ManualJob>();
  const [result, setResult] = useState<ManualJobResult>();
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [restarted, setRestarted] = useState(false);

  async function attempt(fallback: MessageKey, action: () => Promise<void>) {
    setBusy(true);
    setErrors({});
    try {
      await action();
    } catch (error) {
      setErrors(toErrors(error, fallback));
    } finally {
      setBusy(false);
    }
  }

  function read(event: FormEvent) {
    event.preventDefault();
    const text = input.trim();
    if (!text) {
      setErrors({ url: t('jobs.new.error.empty') });
    } else if (SINGLE_URL.test(text)) {
      void attempt('jobs.new.error.extract', async () => {
        const page = await extractJob(text);
        setDraft({
          apply_url: page.apply_url,
          title: page.title_guess,
          company: '',
          location: '',
          description: page.text,
        });
      });
    } else {
      setErrors({});
      setDraft({
        apply_url: '',
        title: text.split('\n')[0]!.trim().slice(0, 200),
        company: '',
        location: '',
        description: text,
      });
    }
  }

  function save(event: FormEvent, job: ManualJob) {
    event.preventDefault();
    const missing: Errors = {};
    if (!job.title.trim()) missing.title = t('jobs.new.error.title');
    if (!job.company.trim()) missing.company = t('jobs.new.error.company');
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    void attempt('jobs.new.error.save', async () => {
      setResult(
        await createManualJob({ ...job, apply_url: job.apply_url.trim() }),
      );
    });
  }

  function restart() {
    setDraft(undefined);
    setResult(undefined);
    setErrors({});
    setRestarted(true);
  }

  const field = (name: keyof ManualJob, label: MessageKey, rows?: number) => (
    <TextField
      name={name}
      label={t(label)}
      value={draft![name]}
      onChange={(value) => setDraft({ ...draft!, [name]: value })}
      error={errors[name]}
      rows={rows}
    />
  );

  return (
    <>
      <h1>{t('page.newJob.title')}</h1>
      {result ? (
        <>
          <p ref={focusOnMount} tabIndex={-1}>
            {result.discard_reason
              ? `${t('jobs.new.discarded')} ${result.discard_reason}`
              : t(result.created ? 'jobs.new.created' : 'jobs.new.exists')}
          </p>
          <p>
            <Link to="/funnel">{t('jobs.new.viewFunnel')}</Link>
          </p>
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                setInput('');
                restart();
              }}
            >
              {t('jobs.new.another')}
            </button>
          </div>
        </>
      ) : draft ? (
        <form
          key="details"
          aria-label={t('jobs.new.details')}
          onSubmit={(event) => save(event, draft)}
        >
          <h2 ref={focusOnMount} tabIndex={-1}>
            {t('jobs.new.details')}
          </h2>
          {field('title', 'jobs.new.title')}
          {field('company', 'jobs.new.company')}
          {field('location', 'jobs.new.location')}
          {field('apply_url', 'jobs.new.url')}
          {field('description', 'jobs.new.description', 12)}
          <Alert message={errors.body} />
          <div className="actions">
            <button type="submit" disabled={busy}>
              {t('jobs.new.save')}
            </button>
            <button type="button" onClick={restart} disabled={busy}>
              {t('jobs.new.back')}
            </button>
          </div>
        </form>
      ) : (
        <form
          key="input"
          ref={restarted ? focusTextarea : undefined}
          aria-label={t('page.newJob.title')}
          onSubmit={read}
        >
          <TextField
            name="input"
            label={t('jobs.new.input')}
            value={input}
            onChange={setInput}
            error={errors.url}
            rows={8}
          />
          <Alert message={errors.body} />
          <button type="submit" disabled={busy}>
            {t(busy ? 'jobs.new.reading' : 'jobs.new.continue')}
          </button>
        </form>
      )}
    </>
  );
}
