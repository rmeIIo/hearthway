import { useEffect, useRef, useState } from 'react';
import {
  ApiError,
  getReprocessEstimate,
  runReprocess,
  type ReprocessEstimate,
  type ReprocessSummary,
} from '../api/client';
import { t, type MessageKey } from '../i18n';
import { acceptPrivacyNotice } from '../privacy/api';
import { PrivacyNoticeDialog } from '../privacy/PrivacyNoticeDialog';

export function ReprocessDialog({
  initial,
  onClose,
}: {
  initial: ReprocessEstimate;
  onClose: () => void;
}) {
  const [estimate, setEstimate] = useState(initial);
  const [running, setRunning] = useState(false);
  const [summary, setSummary] = useState<ReprocessSummary>();
  const [error, setError] = useState<MessageKey>();
  const dialog = useRef<HTMLDialogElement>(null);
  const { calls, remaining, consent, notice } = estimate;

  useEffect(() => {
    const element = dialog.current;
    if (!element || element.open) return;
    // showModal traps focus and makes the page inert; jsdom lacks it.
    if (element.showModal) element.showModal();
    else element.open = true;
  }, [consent]);

  const refresh = async () => setEstimate(await getReprocessEstimate());
  const fail = () => setError('reprocess.error.run');

  async function confirm() {
    setRunning(true);
    setError(undefined);
    try {
      setSummary(await runReprocess(calls));
    } catch (failure) {
      const { status, body } =
        failure instanceof ApiError ? failure : { status: 0, body: undefined };
      const code = (body as { error?: string } | undefined)?.error;
      if (code === 'busy') setError('reprocess.error.busy');
      else if (status === 409 || status === 422) {
        if (code === 'estimate_changed') setError('reprocess.error.changed');
        await refresh().catch(fail);
      } else fail();
    }
    setRunning(false);
  }

  if (!consent && notice) {
    return (
      <PrivacyNoticeDialog
        notice={notice}
        onAccept={() => void acceptPrivacyNotice().then(refresh).catch(onClose)}
        onCancel={onClose}
      />
    );
  }

  return (
    <dialog
      ref={dialog}
      className="privacy-notice"
      aria-modal="true"
      aria-labelledby="reprocess-title"
      onCancel={(event) => {
        // Escape. Closing would not stop a run in progress.
        event.preventDefault();
        if (!running) onClose();
      }}
    >
      <h2 id="reprocess-title">{t('reprocess.title')}</h2>
      {summary ? (
        <>
          <p role="status">
            {t('reprocess.done')
              .replace('{matched}', String(summary.matched))
              .replace('{skipped}', String(summary.skipped))
              .replace('{failed}', String(summary.failed))}
          </p>
          {summary.stoppedBy && (
            <p className="error">
              {t('reprocess.stopped')} {summary.stoppedBy}
            </p>
          )}
        </>
      ) : (
        <>
          <p>
            {calls === 1
              ? t('reprocess.calls.one')
              : t('reprocess.calls').replace('{n}', String(calls))}
          </p>
          <p>{t('reprocess.remaining').replace('{n}', String(remaining))}</p>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {t(error)}
        </p>
      )}
      <div className="actions">
        <button type="button" disabled={running} onClick={onClose}>
          {t(summary ? 'reprocess.close' : 'reprocess.cancel')}
        </button>
        {!summary && (
          <button
            type="button"
            className="primary"
            disabled={running || !consent || calls === 0 || calls > remaining}
            onClick={() => void confirm()}
          >
            {t(running ? 'reprocess.running' : 'reprocess.confirm')}
          </button>
        )}
      </div>
    </dialog>
  );
}
