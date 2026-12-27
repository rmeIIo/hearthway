import { useEffect, useRef } from 'react';
import { t } from '../i18n';

export function PrivacyNoticeDialog({
  notice,
  onAccept,
  onCancel,
}: {
  notice: { provider: string; model: string; system: string; user: string };
  onAccept: () => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const element = dialog.current!;
    if (!element.open) {
      // showModal traps focus and makes the page inert; jsdom lacks it.
      if (element.showModal) element.showModal();
      else element.open = true;
    }
    cancel.current!.focus();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="privacy-notice"
      aria-modal="true"
      aria-labelledby="privacy-title"
      onCancel={(event) => {
        // Escape: the parent decides when the dialog goes away.
        event.preventDefault();
        onCancel();
      }}
    >
      <h2 id="privacy-title">{t('privacy.title')}</h2>
      <p>{t('privacy.intro')}</p>
      <dl>
        <dt>{t('privacy.provider')}</dt>
        <dd>{notice.provider}</dd>
        <dt>{t('privacy.model')}</dt>
        <dd>{notice.model}</dd>
      </dl>
      <h3>{t('privacy.system')}</h3>
      <pre>{notice.system}</pre>
      <h3>{t('privacy.user')}</h3>
      <pre>{notice.user}</pre>
      <div className="actions">
        <button type="button" ref={cancel} onClick={onCancel}>
          {t('privacy.cancel')}
        </button>
        <button type="button" className="primary" onClick={onAccept}>
          {t('privacy.accept')}
        </button>
      </div>
    </dialog>
  );
}
