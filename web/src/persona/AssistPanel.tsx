import { useState } from 'react';
import type { PersonaDraft } from '../../../src/persona/draft';
import { ApiError, apiFetch } from '../api/client';
import { Alert } from '../forms/Alert';
import { t, type MessageKey } from '../i18n';
import { acceptPrivacyNotice } from '../privacy/api';
import { PrivacyNoticeDialog } from '../privacy/PrivacyNoticeDialog';

export interface LlmStatus {
  configured: boolean;
  personaAssist: boolean;
}

type Notice = Parameters<typeof PrivacyNoticeDialog>[0]['notice'];

const ERRORS: Record<string, MessageKey> = {
  not_found: 'persona.assist.disabled',
  llm_not_configured: 'persona.assist.noProvider',
  body_too_large: 'persona.assist.error.tooLarge',
  text_too_large: 'persona.assist.error.tooLarge',
  llm_output_invalid: 'persona.assist.error.output',
  invalid_persona: 'persona.assist.error.persona',
  llm_limit_reached: 'persona.assist.error.limit',
};

export function AssistPanel({
  status,
  onDraft,
}: {
  status: LlmStatus;
  onDraft: (draft: PersonaDraft) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey>();
  const [notice, setNotice] = useState<Notice>();

  const unavailable: MessageKey | undefined = !status.personaAssist
    ? 'persona.assist.disabled'
    : !status.configured
      ? 'persona.assist.noProvider'
      : undefined;

  /** With `accept`, records the consent first and does not ask for it again. */
  async function generate(accept = false) {
    setBusy(true);
    setError(undefined);
    try {
      if (accept) await acceptPrivacyNotice();
      const { draft } = await apiFetch<{ draft: PersonaDraft }>(
        '/persona/draft',
        { method: 'POST', body: JSON.stringify({ text }) },
      );
      onDraft(draft);
    } catch (failure) {
      const body = (failure instanceof ApiError ? failure.body : undefined) as
        { error?: string; notice?: Notice } | undefined;
      if (!accept && body?.error === 'privacy_notice_required') {
        setNotice(body.notice);
      } else {
        setError(ERRORS[body?.error ?? ''] ?? 'persona.assist.error.generate');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="persona-assist-title">
      <h2 id="persona-assist-title">{t('persona.assist.title')}</h2>
      {unavailable && <p>{t(unavailable)}</p>}
      <div className="field">
        <label htmlFor="persona-assist-text">{t('persona.assist.text')}</label>
        <textarea
          id="persona-assist-text"
          rows={8}
          placeholder={t('persona.assist.placeholder')}
          value={text}
          disabled={Boolean(unavailable)}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <button
        type="button"
        disabled={Boolean(unavailable) || busy || !text.trim()}
        onClick={() => void generate()}
      >
        {t('persona.assist.generate')}
      </button>
      <Alert message={error && t(error)} />
      {notice && (
        <PrivacyNoticeDialog
          notice={notice}
          onCancel={() => setNotice(undefined)}
          onAccept={() => {
            setNotice(undefined);
            void generate(true);
          }}
        />
      )}
    </section>
  );
}
