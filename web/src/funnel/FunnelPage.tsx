import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError, apiFetch } from '../api/client';
import { t } from '../i18n';

type Stage =
  | 'new'
  | 'triaged'
  | 'resume_ready'
  | 'applied'
  | 'interview'
  | 'offer'
  | 'discarded'
  | 'rejected'
  | 'possibly_closed';

interface Job {
  id: number;
  title: string | null;
  company: string | null;
  stage: Stage;
  history: { from: Stage; to: Stage; at: string; note: string | null }[];
}

interface Board {
  stages: Stage[];
  jobs: Job[];
}

interface Move {
  to: Stage;
  date?: string;
  note?: string;
}

type Errors = Record<string, string>;

// The server requires a date and a note for these.
const DATED: Stage[] = ['applied', 'interview', 'offer', 'rejected'];

const DRAG_TYPE = 'application/x-hearthway-job';

const stageName = (stage: Stage) => t(`funnel.stage.${stage}`);

// The local day: toISOString() would give the UTC one.
const today = () => new Date().toLocaleDateString('sv-SE');

const focusOnMount = (element: HTMLElement | null) => element?.focus();

/** Field messages of a 400; anything else becomes a form-level message. */
function toErrors(error: unknown): Errors {
  const fields =
    error instanceof ApiError
      ? (error.body as { fields?: { field: string; message: string }[] })
          ?.fields
      : undefined;
  if (!fields?.length) return { body: t('funnel.error.save') };
  return Object.fromEntries(fields.map((f) => [f.field, f.message]));
}

function MoveForm({
  label,
  errors,
  onSave,
  onCancel,
}: {
  label: string;
  errors: Errors;
  onSave: (date: string, note: string) => void;
  onCancel: () => void;
}) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSave(String(data.get('date')), String(data.get('note')));
  }

  const field = (name: 'date' | 'note') => ({
    id: `funnel-${name}`,
    name,
    required: true,
    'aria-invalid': errors[name] ? true : undefined,
    'aria-describedby': errors[name] ? `funnel-${name}-error` : undefined,
  });
  const fieldError = (name: 'date' | 'note') =>
    errors[name] && (
      <p id={`funnel-${name}-error`} className="error" role="alert">
        {errors[name]}
      </p>
    );
  const formError = errors.body ?? errors.to;

  return (
    <form aria-label={label} onSubmit={handleSubmit}>
      <div className="field">
        <label htmlFor="funnel-date">{t('funnel.date')}</label>
        <input
          {...field('date')}
          type="date"
          defaultValue={today()}
          max={today()}
          ref={focusOnMount}
        />
        {fieldError('date')}
      </div>
      <div className="field">
        <label htmlFor="funnel-note">{t('funnel.note')}</label>
        <input {...field('note')} />
        {fieldError('note')}
      </div>
      {formError && (
        <p className="error" role="alert">
          {formError}
        </p>
      )}
      <div className="actions">
        <button type="submit">{t('funnel.save')}</button>
        <button type="button" onClick={onCancel}>
          {t('funnel.cancel')}
        </button>
      </div>
    </form>
  );
}

export function FunnelPage() {
  const [board, setBoard] = useState<Board>();
  const [alert, setAlert] = useState<string>();
  const [pending, setPending] = useState<{ id: number; to: Stage }>();
  const [errors, setErrors] = useState<Errors>({});
  // A moved card is remounted in its new column, which loses the focus.
  const [focus, setFocus] = useState<{ id: number }>();
  const saving = useRef(false);

  const load = () =>
    apiFetch<Board>('/funnel').then(setBoard, () =>
      setAlert(t('funnel.error.load')),
    );

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (focus) document.getElementById(`move-${focus.id}`)?.focus();
  }, [focus]);

  async function send(id: number, move: Move) {
    if (saving.current) return;
    saving.current = true;
    try {
      try {
        await apiFetch(`/funnel/jobs/${id}/stage`, {
          method: 'POST',
          body: JSON.stringify(move),
        });
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 409)) {
          // Only a dated move has a form to show the errors in.
          if (move.date === undefined) setAlert(t('funnel.error.save'));
          else setErrors(toErrors(error));
          return;
        }
        const { from, to } = error.body as { from: Stage; to: Stage };
        setAlert(
          t('funnel.error.invalid')
            .replace('{from}', stageName(from))
            .replace('{to}', stageName(to)),
        );
      }
      setPending(undefined);
      // Also after a refusal: another tab may have moved the job.
      await load();
      setFocus({ id });
    } finally {
      saving.current = false;
    }
  }

  function requestMove(job: Job, to: Stage) {
    if (job.stage === to || saving.current) return;
    setAlert(undefined);
    setErrors({});
    if (DATED.includes(to)) {
      setPending({ id: job.id, to });
    } else {
      setPending(undefined);
      void send(job.id, { to });
    }
  }

  return (
    <>
      <h1>{t('page.funnel.title')}</h1>
      {alert && (
        <p className="error" role="alert">
          {alert}
        </p>
      )}
      <div className="board">
        {board?.stages.map((stage) => {
          const jobs = board.jobs.filter((job) => job.stage === stage);
          return (
            <section
              key={stage}
              aria-labelledby={`column-${stage}`}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const id = Number(event.dataTransfer.getData(DRAG_TYPE));
                const job = board.jobs.find((j) => j.id === id);
                if (job) requestMove(job, stage);
              }}
            >
              <h2 id={`column-${stage}`}>{stageName(stage)}</h2>
              {jobs.length === 0 && <p>{t('funnel.empty')}</p>}
              <ul>
                {jobs.map((job) => (
                  <li
                    key={job.id}
                    // A draggable parent breaks text selection in the inputs.
                    draggable={pending?.id !== job.id}
                    onDragStart={(event) =>
                      event.dataTransfer.setData(DRAG_TYPE, String(job.id))
                    }
                  >
                    <h3>{job.title}</h3>
                    <p>{job.company}</p>
                    <div className="field">
                      <label htmlFor={`move-${job.id}`}>
                        {t('funnel.moveTo')}
                      </label>
                      <select
                        id={`move-${job.id}`}
                        aria-label={`${t('funnel.moveTo')} ${job.title}`}
                        value=""
                        onChange={(event) =>
                          requestMove(job, event.target.value as Stage)
                        }
                      >
                        <option value="" disabled>
                          {t('funnel.chooseStage')}
                        </option>
                        {board.stages
                          .filter((other) => other !== job.stage)
                          .map((other) => (
                            <option key={other} value={other}>
                              {stageName(other)}
                            </option>
                          ))}
                      </select>
                    </div>
                    {pending?.id === job.id && (
                      <MoveForm
                        key={pending.to}
                        label={`${t('funnel.moveTo')} ${stageName(pending.to)}`}
                        errors={errors}
                        onSave={(date, note) =>
                          void send(job.id, { to: pending.to, date, note })
                        }
                        onCancel={() => {
                          setPending(undefined);
                          setFocus({ id: job.id });
                        }}
                      />
                    )}
                    <details>
                      <summary>{t('funnel.history')}</summary>
                      {job.history.length === 0 ? (
                        <p>{t('funnel.history.empty')}</p>
                      ) : (
                        <ol>
                          {job.history.map((event, i) => (
                            <li key={i}>
                              {stageName(event.from)} → {stageName(event.to)},{' '}
                              {event.at.slice(0, 10)}
                              {event.note && <p>{event.note}</p>}
                            </li>
                          ))}
                        </ol>
                      )}
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}
