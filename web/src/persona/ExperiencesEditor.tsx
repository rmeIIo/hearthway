import { useRef, type ReactNode } from 'react';
import { Alert } from '../forms/Alert';
import { t } from '../i18n';
import {
  newBullet,
  slugify,
  type BulletDraft,
  type ExperienceDraft,
} from './experiences';

const LANGUAGES = ['pt', 'en'] as const;
const ORIGINS = ['user', 'ai'] as const;

const newExperience = (): ExperienceDraft => ({
  isNew: true,
  slug: slugify('', ''),
  company: '',
  role: { pt: '', en: '' },
  start: '',
  end: '',
  present: false,
  bullets: [],
});

type Field = (
  name: string,
  label: string,
  value: string,
  onChange: (value: string) => void,
  type?: string,
) => ReactNode;

export function ExperiencesEditor({
  experiences,
  onChange,
  errors,
  field,
}: {
  experiences: ExperienceDraft[];
  /** `removed` holds the evidence ids of removed bullets. */
  onChange: (experiences: ExperienceDraft[], removed?: string[]) => void;
  errors: Record<string, string>;
  field: Field;
}) {
  const addExperience = useRef<HTMLButtonElement>(null);
  const evidenceIds = (bullets: BulletDraft[]) =>
    bullets.map((b) => b.evidenceId ?? b.id);

  const setExperience = (index: number, patch: Partial<ExperienceDraft>) =>
    onChange(
      experiences.map((e, i) => {
        if (i !== index) return e;
        const next = { ...e, ...patch };
        // A slug the user typed no longer matches the suggestion, so it stays.
        if (e.isNew && e.slug === slugify(e.company, e.start)) {
          next.slug = patch.slug ?? slugify(next.company, next.start);
        }
        return next;
      }),
    );

  // A group error (no language filled) has no input of its own.
  const byLang = (
    name: string,
    legend: string,
    labels: Record<'pt' | 'en', string>,
    value: Record<'pt' | 'en', string>,
    set: (value: Record<'pt' | 'en', string>) => void,
  ) => (
    <fieldset
      name={name}
      tabIndex={-1}
      aria-invalid={errors[name] ? true : undefined}
      aria-describedby={errors[name] ? `${name}-error` : undefined}
    >
      <legend>{legend}</legend>
      {LANGUAGES.map((lang) => (
        <div key={lang}>
          {field(`${name}.${lang}`, labels[lang], value[lang], (text) =>
            set({ ...value, [lang]: text }),
          )}
        </div>
      ))}
      <Alert id={`${name}-error`} message={errors[name]} />
    </fieldset>
  );

  return (
    <fieldset>
      <legend>{t('persona.experiences')}</legend>
      {experiences.map((experience, i) => {
        const n = i + 1;
        const file = `experiences/${experience.slug}.md`;
        const set = (patch: Partial<ExperienceDraft>) =>
          setExperience(i, patch);
        const setBullet = (index: number, patch: Partial<BulletDraft>) =>
          set({
            bullets: experience.bullets.map((b, j) =>
              j === index ? { ...b, ...patch } : b,
            ),
          });
        return (
          <fieldset key={i}>
            <legend>{`${t('persona.experience')} ${n}`}</legend>
            {field(
              `${file}:company`,
              `${t('persona.experience.company')} ${n}`,
              experience.company,
              (company) => set({ company }),
            )}
            {field(
              `experiences:${i}.slug`,
              `${t('persona.experience.slug')} ${n}`,
              experience.slug,
              (slug) => set({ slug }),
            )}
            {byLang(
              `${file}:role`,
              `${t('persona.experience.role')} ${n}`,
              {
                pt: `${t('persona.experience.role.pt')} ${n}`,
                en: `${t('persona.experience.role.en')} ${n}`,
              },
              experience.role,
              (role) => set({ role }),
            )}
            {field(
              `${file}:period.start`,
              `${t('persona.experience.start')} ${n}`,
              experience.start,
              (start) => set({ start }),
              'month',
            )}
            {!experience.present &&
              field(
                `${file}:period.end`,
                `${t('persona.experience.end')} ${n}`,
                experience.end,
                (end) => set({ end }),
                'month',
              )}
            <label>
              <input
                type="checkbox"
                aria-label={`${t('persona.experience.present')} ${n}`}
                checked={experience.present}
                onChange={(event) => set({ present: event.target.checked })}
              />{' '}
              {t('persona.experience.present')}
            </label>

            {experience.bullets.map((bullet, j) => {
              const m = `${n}.${j + 1}`;
              const path = `${file}:bullets.${j}`;
              return (
                <fieldset key={j}>
                  <legend>{`${t('persona.bullet')} ${m}`}</legend>
                  {field(
                    `${path}.id`,
                    `${t('persona.bullet.id')} ${m}`,
                    bullet.id,
                    (id) =>
                      setBullet(j, {
                        id,
                        evidenceId: bullet.evidenceId ?? bullet.id,
                      }),
                  )}
                  {byLang(
                    `${path}.text`,
                    `${t('persona.bullet.text')} ${m}`,
                    {
                      pt: `${t('persona.bullet.text.pt')} ${m}`,
                      en: `${t('persona.bullet.text.en')} ${m}`,
                    },
                    bullet.text,
                    (text) => setBullet(j, { text }),
                  )}
                  {field(
                    `${path}.tags`,
                    `${t('persona.bullet.tags')} ${m}`,
                    bullet.tags,
                    (tags) => setBullet(j, { tags }),
                  )}
                  <label>
                    <input
                      type="checkbox"
                      aria-label={`${t('persona.bullet.pending')} ${m}`}
                      checked={bullet.metric.pending}
                      onChange={(event) =>
                        setBullet(j, {
                          metric: {
                            ...bullet.metric,
                            pending: event.target.checked,
                          },
                        })
                      }
                    />{' '}
                    {t('persona.bullet.pending')}
                  </label>
                  {!bullet.metric.pending &&
                    field(
                      `${path}.metric`,
                      `${t('persona.bullet.metric')} ${m}`,
                      bullet.metric.value,
                      (value) =>
                        setBullet(j, { metric: { pending: false, value } }),
                      'number',
                    )}
                  <div className="field">
                    <label htmlFor={`${path}.origin`}>
                      {`${t('persona.bullet.origin')} ${m}`}
                    </label>
                    <select
                      id={`${path}.origin`}
                      value={bullet.origin}
                      onChange={(event) =>
                        setBullet(j, {
                          origin: event.target.value as BulletDraft['origin'],
                        })
                      }
                    >
                      {ORIGINS.map((origin) => (
                        <option key={origin} value={origin}>
                          {t(`persona.bullet.origin.${origin}`)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label>
                    <input
                      type="checkbox"
                      aria-label={`${t('persona.bullet.confirmed')} ${m}`}
                      checked={bullet.confirmed}
                      onChange={(event) =>
                        setBullet(j, { confirmed: event.target.checked })
                      }
                    />{' '}
                    {t('persona.bullet.confirmed')}
                  </label>
                  <button
                    type="button"
                    aria-label={`${t('persona.bullet.remove')} ${m}`}
                    onClick={(event) => {
                      event.currentTarget
                        .closest('fieldset')!
                        .parentElement!.querySelector<HTMLElement>(
                          ':scope > [data-add-bullet]',
                        )!
                        .focus();
                      onChange(
                        experiences.map((e, k) =>
                          k === i
                            ? {
                                ...e,
                                bullets: e.bullets.filter((_, l) => l !== j),
                              }
                            : e,
                        ),
                        evidenceIds([bullet]),
                      );
                    }}
                  >
                    {t('persona.bullet.remove')}
                  </button>
                </fieldset>
              );
            })}
            <button
              type="button"
              data-add-bullet
              aria-label={`${t('persona.bullet.add')} ${n}`}
              onClick={() =>
                set({
                  bullets: [
                    ...experience.bullets,
                    newBullet(experiences, experience.slug),
                  ],
                })
              }
            >
              {t('persona.bullet.add')}
            </button>
            <button
              type="button"
              aria-label={`${t('persona.experience.remove')} ${n}`}
              onClick={() => {
                addExperience.current?.focus();
                onChange(
                  experiences.filter((_, k) => k !== i),
                  evidenceIds(experience.bullets),
                );
              }}
            >
              {t('persona.experience.remove')}
            </button>
          </fieldset>
        );
      })}
      <button
        type="button"
        ref={addExperience}
        onClick={() => onChange([...experiences, newExperience()])}
      >
        {t('persona.experience.add')}
      </button>
    </fieldset>
  );
}
