import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PersonaData } from '../../../src/persona/schema';
import { ApiError, apiFetch } from '../api/client';
import { Alert } from '../forms/Alert';
import { TextField } from '../forms/TextField';
import { t, type MessageKey } from '../i18n';
import { mergeDraft } from './assist';
import { AssistPanel, type LlmStatus } from './AssistPanel';
import {
  fromExperience,
  renameBulletIn,
  settleEvidence,
  toExperience,
  toList,
  type ExperienceDraft,
} from './experiences';
import { ExperiencesEditor } from './ExperiencesEditor';

const CONTACT = ['email', 'phone', 'address', 'documents'] as const;
const LANGUAGES = ['pt', 'en'] as const;
const REMOTE = ['any', 'yes', 'no'] as const;
const WEIGHTS = [
  'required_skills',
  'desired_skills',
  'seniority',
  'domain',
  'location',
] as const;

type Language = (typeof LANGUAGES)[number];
type Weight = (typeof WEIGHTS)[number];
type Saved = { data: PersonaData; personaVersion: string };
/** Messages by `${file}:${path}`; the empty key is the form-level alert. */
type Errors = Record<string, string>;

// Numbers and comma-separated lists stay as typed text until the save.
export interface Draft {
  name: string;
  headline: string;
  contact: Record<(typeof CONTACT)[number], string>;
  sensitive: string[];
  links: { label: string; url: string }[];
  languages: Language[];
  role: string;
  targetLevel: string;
  location: string;
  remote: (typeof REMOTE)[number];
  level: string;
  blocklist: string;
  allowlist: string;
  weights: Record<Weight, string>;
  skills: { name: string; level: string; evidence: string[] }[];
  experiences: ExperienceDraft[];
}

const blank: Draft = {
  name: '',
  headline: '',
  contact: { email: '', phone: '', address: '', documents: '' },
  sensitive: [],
  links: [],
  languages: [],
  role: '',
  targetLevel: '',
  location: '',
  remote: 'any',
  level: '',
  blocklist: '',
  allowlist: '',
  weights: {
    required_skills: '40',
    desired_skills: '20',
    seniority: '20',
    domain: '10',
    location: '10',
  },
  skills: [],
  experiences: [],
};

const fromData = ({
  persona,
  preferences,
  skills,
  experiences,
}: PersonaData): Draft => ({
  name: persona.identity.name,
  headline: persona.identity.headline,
  contact: { ...blank.contact, ...persona.contact },
  sensitive: persona.sensitive_fields,
  links: persona.links,
  languages: persona.languages,
  role: persona.target.role,
  targetLevel: persona.target.level,
  location: preferences.location,
  remote: preferences.remote,
  level: preferences.level.join(', '),
  blocklist: preferences.blocklist.join(', '),
  allowlist: preferences.allowlist.join(', '),
  weights: Object.fromEntries(
    WEIGHTS.map((key) => [key, String(preferences.weights[key])]),
  ) as Draft['weights'],
  skills: skills.skills.map((s) => ({ ...s, level: String(s.level) })),
  experiences: experiences.map(fromExperience),
});

// The server sets schema_version.
const toBundle = (draft: Draft) => ({
  persona: {
    identity: { name: draft.name, headline: draft.headline },
    // All four keys, even empty: a sensitive path must exist in the file.
    contact: draft.contact,
    links: draft.links.filter((l) => l.label.trim() && l.url.trim()),
    languages: draft.languages,
    target: { role: draft.role, level: draft.targetLevel },
    sensitive_fields: draft.sensitive,
  },
  preferences: {
    location: draft.location,
    remote: draft.remote,
    level: toList(draft.level),
    blocklist: toList(draft.blocklist),
    allowlist: toList(draft.allowlist),
    weights: Object.fromEntries(
      WEIGHTS.map((key) => [key, Number(draft.weights[key])]),
    ),
  },
  skills: {
    skills: draft.skills.map((s) => ({ ...s, level: Number(s.level) })),
  },
  experiences: draft.experiences.map(toExperience),
});

/** An issue with no field on screen goes to the form-level alert. */
function toErrors(error: unknown, form: HTMLFormElement): Errors {
  const issues =
    error instanceof ApiError && error.status === 422
      ? (
          error.body as {
            issues?: { file: string; path: string; message: string }[];
          }
        )?.issues
      : undefined;
  if (!issues?.length) return { '': t('persona.error.save') };
  const names = new Set(
    Array.from(form.querySelectorAll('[name]'), (element) =>
      element.getAttribute('name'),
    ),
  );
  const errors: Errors = {};
  for (const { file, path, message } of issues) {
    const name = `${file}:${path}`;
    const known = path !== '' && names.has(name);
    const key = known ? name : '';
    const text = known || !path ? message : `${name}: ${message}`;
    errors[key] = errors[key] ? `${errors[key]}; ${text}` : text;
  }
  return errors;
}

export function PersonaPage() {
  const [draft, setDraft] = useState<Draft>();
  const [status, setStatus] = useState<MessageKey>();
  const [errors, setErrors] = useState<Errors>({});
  const [llm, setLlm] = useState<LlmStatus>();
  const saving = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const addLink = useRef<HTMLButtonElement>(null);
  const addSkill = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    apiFetch<LlmStatus>('/llm/status').then(
      setLlm,
      // Unknown: the draft route still refuses when unavailable.
      () => setLlm({ configured: true, personaAssist: true }),
    );
    apiFetch<Saved>('/persona').then(
      ({ data }) => setDraft(fromData(data)),
      (error: unknown) => {
        // No form on other errors: saving a blank one would replace the persona.
        if (error instanceof ApiError && error.status === 404) {
          setDraft(blank);
          setStatus('persona.empty');
        } else {
          setStatus('persona.error.load');
        }
      },
    );
  }, []);

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const heading = <h1>{t('page.persona.title')}</h1>;
  if (!draft) {
    return (
      <>
        {heading}
        {status === 'persona.error.load' && <Alert message={t(status)} />}
      </>
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !draft) return;
    saving.current = true;
    const element = event.currentTarget;
    const sent = draft;
    setStatus(undefined);
    try {
      const { data } = await apiFetch<Saved>('/persona', {
        method: 'PUT',
        body: JSON.stringify(toBundle(sent)),
      });
      // Whatever was typed while saving is kept.
      setDraft((current) => (current === sent ? fromData(data) : current));
      setErrors({});
      setStatus('persona.saved');
    } catch (error) {
      setErrors(toErrors(error, element));
    } finally {
      saving.current = false;
    }
  }

  async function loadExample() {
    if (!window.confirm(t('persona.example.confirm'))) return;
    try {
      const { data } = await apiFetch<Saved>('/persona/example');
      setDraft(fromData(data));
      setErrors({});
      setStatus('persona.example.loaded');
    } catch {
      setErrors({ '': t('persona.example.error') });
    }
  }

  const update = (patch: Partial<Draft>) => {
    setDraft((current) => current && { ...current, ...patch });
    setStatus(undefined);
  };

  const toggle = <T,>(list: T[], item: T, on: boolean) =>
    on ? [...list, item] : list.filter((other) => other !== item);

  const field = (
    name: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    type?: string,
  ) => (
    <TextField
      name={name}
      label={label}
      value={value}
      onChange={onChange}
      error={errors[name]}
      type={type}
    />
  );

  const setLink = (index: number, patch: Partial<Draft['links'][number]>) =>
    update({
      links: draft.links.map((l, i) => (i === index ? { ...l, ...patch } : l)),
    });

  const setSkill = (index: number, patch: Partial<Draft['skills'][number]>) =>
    update({
      skills: draft.skills.map((s, i) =>
        i === index ? { ...s, ...patch } : s,
      ),
    });

  // Row errors are keyed by position, so removing a row makes them stale.
  const removeRow = (patch: Partial<Draft>, add: HTMLButtonElement | null) => {
    update(patch);
    setErrors({});
    add?.focus();
  };

  const languagesError = errors['persona.yaml:languages'];
  const weightsError = errors['preferences.yaml:weights'];
  const total = WEIGHTS.reduce(
    (sum, key) => sum + Number(draft.weights[key]),
    0,
  );

  return (
    <>
      {heading}
      {/* Outside the form, so Enter in a field cannot trigger it. */}
      <button type="button" onClick={loadExample}>
        {t('persona.example.load')}
      </button>
      {status === 'persona.empty' && <p>{t(status)}</p>}
      {llm && (
        <AssistPanel
          status={llm}
          onDraft={(assisted) => {
            // Merged into what is on screen now, typed while waiting included.
            setDraft((current) => current && mergeDraft(current, assisted));
            setStatus('persona.assist.added');
          }}
        />
      )}
      {status === 'persona.assist.added' && <p role="status">{t(status)}</p>}
      <form
        ref={form}
        aria-label={t('page.persona.title')}
        onSubmit={handleSubmit}
        noValidate
      >
        <fieldset>
          <legend>{t('persona.identity')}</legend>
          {field(
            'persona.yaml:identity.name',
            t('persona.name'),
            draft.name,
            (name) => update({ name }),
          )}
          {field(
            'persona.yaml:identity.headline',
            t('persona.headline'),
            draft.headline,
            (headline) => update({ headline }),
          )}
        </fieldset>

        <fieldset>
          <legend>{t('persona.contact')}</legend>
          {CONTACT.map((key) => {
            const path = `contact.${key}`;
            return (
              <div key={key} className="field">
                {field(
                  `persona.yaml:${path}`,
                  t(`persona.${key}`),
                  draft.contact[key],
                  (value) =>
                    update({ contact: { ...draft.contact, [key]: value } }),
                )}
                <label>
                  <input
                    type="checkbox"
                    aria-label={`${t(`persona.${key}`)}: ${t('persona.sensitive')}`}
                    checked={draft.sensitive.includes(path)}
                    onChange={(event) =>
                      update({
                        sensitive: toggle(
                          draft.sensitive,
                          path,
                          event.target.checked,
                        ),
                      })
                    }
                  />{' '}
                  {t('persona.sensitive')}
                </label>
              </div>
            );
          })}
        </fieldset>

        <fieldset>
          <legend>{t('persona.links')}</legend>
          {draft.links.map((link, i) => (
            <div key={i} className="row">
              {field(
                `persona.yaml:links.${i}.label`,
                `${t('persona.link.label')} ${i + 1}`,
                link.label,
                (label) => setLink(i, { label }),
              )}
              {field(
                `persona.yaml:links.${i}.url`,
                `${t('persona.link.url')} ${i + 1}`,
                link.url,
                (url) => setLink(i, { url }),
              )}
              <button
                type="button"
                aria-label={`${t('persona.link.remove')} ${i + 1}`}
                onClick={() =>
                  removeRow(
                    { links: draft.links.filter((_, n) => n !== i) },
                    addLink.current,
                  )
                }
              >
                {t('persona.link.remove')}
              </button>
            </div>
          ))}
          <button
            type="button"
            ref={addLink}
            onClick={() =>
              update({ links: [...draft.links, { label: '', url: '' }] })
            }
          >
            {t('persona.link.add')}
          </button>
        </fieldset>

        <fieldset name="persona.yaml:languages">
          <legend>{t('persona.languages')}</legend>
          {LANGUAGES.map((lang) => (
            <div key={lang}>
              <label>
                <input
                  type="checkbox"
                  checked={draft.languages.includes(lang)}
                  aria-invalid={languagesError ? true : undefined}
                  aria-describedby={
                    languagesError ? 'languages-error' : undefined
                  }
                  onChange={(event) =>
                    update({
                      languages: toggle(
                        draft.languages,
                        lang,
                        event.target.checked,
                      ),
                    })
                  }
                />{' '}
                {t(`persona.language.${lang}`)}
              </label>
            </div>
          ))}
          <Alert id="languages-error" message={languagesError} />
        </fieldset>

        <fieldset>
          <legend>{t('persona.target')}</legend>
          {field(
            'persona.yaml:target.role',
            t('persona.role'),
            draft.role,
            (role) => update({ role }),
          )}
          {field(
            'persona.yaml:target.level',
            t('persona.targetLevel'),
            draft.targetLevel,
            (targetLevel) => update({ targetLevel }),
          )}
        </fieldset>

        <fieldset>
          <legend>{t('persona.preferences')}</legend>
          {field(
            'preferences.yaml:location',
            t('persona.location'),
            draft.location,
            (location) => update({ location }),
          )}
          <div className="field">
            <label htmlFor="persona-remote">{t('persona.remote')}</label>
            <select
              id="persona-remote"
              value={draft.remote}
              onChange={(event) =>
                update({ remote: event.target.value as Draft['remote'] })
              }
            >
              {REMOTE.map((option) => (
                <option key={option} value={option}>
                  {t(`persona.remote.${option}`)}
                </option>
              ))}
            </select>
          </div>
          {(['level', 'blocklist', 'allowlist'] as const).map((key) => (
            <div key={key} className="field">
              {field(
                `preferences.yaml:${key}`,
                t(`persona.${key}`),
                draft[key],
                (value) => update({ [key]: value }),
              )}
            </div>
          ))}
          <fieldset name="preferences.yaml:weights">
            <legend>{t('persona.weights')}</legend>
            {WEIGHTS.map((key) => {
              const name = `preferences.yaml:weights.${key}`;
              return (
                <div key={key} className="field">
                  <label htmlFor={name}>{t(`persona.weight.${key}`)}</label>
                  <input
                    id={name}
                    name={name}
                    type="number"
                    value={draft.weights[key]}
                    aria-invalid={
                      errors[name] || weightsError ? true : undefined
                    }
                    aria-describedby={
                      errors[name] || weightsError
                        ? `${name}-error weights-error`
                        : undefined
                    }
                    onChange={(event) =>
                      update({
                        weights: {
                          ...draft.weights,
                          [key]: event.target.value,
                        },
                      })
                    }
                  />
                  <Alert id={`${name}-error`} message={errors[name]} />
                </div>
              );
            })}
            <p>
              {t('persona.total')}: {total}
            </p>
            <Alert id="weights-error" message={weightsError} />
          </fieldset>
        </fieldset>

        <fieldset>
          <legend>{t('persona.skills')}</legend>
          {draft.skills.map((skill, i) => (
            <div key={i} className="row">
              {field(
                `skills.yaml:skills.${i}.name`,
                `${t('persona.skill.name')} ${i + 1}`,
                skill.name,
                (name) => setSkill(i, { name }),
              )}
              {field(
                `skills.yaml:skills.${i}.level`,
                `${t('persona.skill.level')} ${i + 1}`,
                skill.level,
                (level) => setSkill(i, { level }),
                'number',
              )}
              <button
                type="button"
                aria-label={`${t('persona.skill.remove')} ${i + 1}`}
                onClick={() =>
                  removeRow(
                    { skills: draft.skills.filter((_, n) => n !== i) },
                    addSkill.current,
                  )
                }
              >
                {t('persona.skill.remove')}
              </button>
            </div>
          ))}
          <button
            type="button"
            ref={addSkill}
            onClick={() =>
              update({
                skills: [
                  ...draft.skills,
                  { name: '', level: '', evidence: [] },
                ],
              })
            }
          >
            {t('persona.skill.add')}
          </button>
        </fieldset>

        <ExperiencesEditor
          experiences={draft.experiences}
          errors={errors}
          field={field}
          onChange={(experiences, removed) => {
            const skills = (removed ?? []).reduce(
              (list, id) => renameBulletIn(list, id, ''),
              draft.skills,
            );
            update(settleEvidence(experiences, skills));
            // Row errors are keyed by position, as in removeRow.
            if (removed) setErrors({});
          }}
        />

        <Alert message={errors['']} />
        {(status === 'persona.saved' ||
          status === 'persona.example.loaded') && (
          <p role="status">{t(status)}</p>
        )}
        <button type="submit">{t('persona.save')}</button>
      </form>
    </>
  );
}
