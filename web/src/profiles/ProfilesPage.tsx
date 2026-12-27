import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ApiError, apiFetch } from '../api/client';
import { t, type MessageKey } from '../i18n';

interface Profile {
  id: number;
  keyword: string;
  location: string | null;
  experience_levels: string[];
  remote: boolean;
  source_ids: string[];
  enabled: boolean;
}

type Input = Omit<Profile, 'id' | 'enabled'>;
type Errors = Record<string, string>;

// Empty items are kept on purpose: the API rejects them naming the field.
const toList = (text: string) =>
  text.trim() === '' ? [] : text.split(',').map((item) => item.trim());

// Opening or closing a row's form removes the focused button, so focus must
// move. Module-level: a stable ref only runs on mount and unmount.
const focusOnMount = (element: HTMLElement | null) => element?.focus();

/** Field messages of a 400; anything else becomes a form-level message. */
function toErrors(error: unknown): Errors {
  const fields =
    error instanceof ApiError
      ? (error.body as { fields?: { field: string; message: string }[] })
          ?.fields
      : undefined;
  if (!fields?.length) return { body: t('profiles.error.save') };
  return Object.fromEntries(fields.map((f) => [f.field, f.message]));
}

function Field({
  name,
  label,
  error,
  defaultValue,
  focus,
}: {
  name: string;
  label: MessageKey;
  error?: string;
  defaultValue?: string;
  focus?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{t(label)}</label>
      <input
        id={id}
        name={name}
        defaultValue={defaultValue}
        ref={focus ? focusOnMount : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p id={`${id}-error`} className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function ProfileForm({
  label,
  submit,
  profile,
  onSave,
  onCancel,
}: {
  label: string;
  submit: MessageKey;
  profile?: Profile;
  onSave: (input: Input) => Promise<void>;
  onCancel?: () => void;
}) {
  const [errors, setErrors] = useState<Errors>({});
  const saving = useRef(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    saving.current = true;
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '');
    try {
      await onSave({
        keyword: text('keyword'),
        location: text('location').trim() || null,
        experience_levels: toList(text('experience_levels')),
        remote: data.has('remote'),
        source_ids: toList(text('source_ids')),
      });
      setErrors({});
      form.reset();
    } catch (error) {
      setErrors(toErrors(error));
    } finally {
      saving.current = false;
    }
  }

  return (
    <form aria-label={label} onSubmit={handleSubmit}>
      <Field
        name="keyword"
        label="profiles.keyword"
        error={errors.keyword}
        defaultValue={profile?.keyword}
        focus={!!profile}
      />
      <Field
        name="location"
        label="profiles.location"
        error={errors.location}
        defaultValue={profile?.location ?? ''}
      />
      <Field
        name="experience_levels"
        label="profiles.levels"
        error={errors.experience_levels}
        defaultValue={profile?.experience_levels.join(', ')}
      />
      <label>
        <input type="checkbox" name="remote" defaultChecked={profile?.remote} />{' '}
        {t('profiles.remote')}
      </label>
      {errors.remote && (
        <p className="error" role="alert">
          {errors.remote}
        </p>
      )}
      <Field
        name="source_ids"
        label="profiles.sources"
        error={errors.source_ids}
        defaultValue={profile?.source_ids.join(', ')}
      />
      {errors.body && (
        <p className="error" role="alert">
          {errors.body}
        </p>
      )}
      <div className="actions">
        <button type="submit">{t(submit)}</button>
        {onCancel && (
          <button type="button" onClick={onCancel}>
            {t('profiles.cancel')}
          </button>
        )}
      </div>
    </form>
  );
}

export function ProfilesPage() {
  const [profiles, setProfiles] = useState<Profile[]>();
  const [failure, setFailure] = useState<MessageKey>();
  const [editing, setEditing] = useState<number>();
  // The row whose Edit button gets the focus back when its form closes.
  const [edited, setEdited] = useState<number>();

  useEffect(() => {
    apiFetch<Profile[]>('/search-profiles').then(setProfiles, () =>
      setFailure('profiles.error.load'),
    );
  }, []);

  async function create(input: Input) {
    const created = await apiFetch<Profile>('/search-profiles', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    setProfiles((list) => [...(list ?? []), created]);
  }

  async function update(id: number, patch: Partial<Profile>) {
    const updated = await apiFetch<Profile>(`/search-profiles/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    setProfiles((list) => list?.map((p) => (p.id === id ? updated : p)));
  }

  function close(id: number) {
    setEditing(undefined);
    setEdited(id);
  }

  const toggle = (profile: Profile) => {
    setFailure(undefined);
    update(profile.id, { enabled: !profile.enabled }).catch(() =>
      setFailure('profiles.error.save'),
    );
  };

  return (
    <>
      <h1>{t('page.profiles.title')}</h1>
      {failure && (
        <p className="error" role="alert">
          {t(failure)}
        </p>
      )}
      {profiles?.length === 0 && <p>{t('profiles.empty')}</p>}
      <div className="split">
        <ul className="profile-list">
          {profiles?.map((profile) => (
            <li key={profile.id}>
              {editing === profile.id ? (
                <ProfileForm
                  label={`${t('profiles.edit')} ${profile.keyword}`}
                  submit="profiles.save"
                  profile={profile}
                  onSave={async (input) => {
                    await update(profile.id, input);
                    close(profile.id);
                  }}
                  onCancel={() => close(profile.id)}
                />
              ) : (
                <>
                  <h2>{profile.keyword}</h2>
                  <p>
                    {[
                      profile.location,
                      profile.experience_levels.join(', '),
                      profile.remote && t('profiles.remote'),
                      profile.source_ids.join(', '),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className={profile.enabled ? 'state on' : 'state'}>
                    {t(
                      profile.enabled
                        ? 'profiles.enabled'
                        : 'profiles.disabled',
                    )}
                  </p>
                  <div className="actions">
                    <button
                      type="button"
                      ref={edited === profile.id ? focusOnMount : undefined}
                      aria-label={`${t('profiles.edit')} ${profile.keyword}`}
                      onClick={() => setEditing(profile.id)}
                    >
                      {t('profiles.edit')}
                    </button>
                    <button
                      type="button"
                      aria-label={`${t(profile.enabled ? 'profiles.disable' : 'profiles.enable')} ${profile.keyword}`}
                      onClick={() => toggle(profile)}
                    >
                      {t(
                        profile.enabled
                          ? 'profiles.disable'
                          : 'profiles.enable',
                      )}
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
        <section>
          <h2>{t('profiles.new')}</h2>
          <ProfileForm
            label={t('profiles.new')}
            submit="profiles.create"
            onSave={create}
          />
        </section>
      </div>
    </>
  );
}
