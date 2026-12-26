import { t, type MessageKey } from '../i18n';

export function PlaceholderPage({ title }: { title: MessageKey }) {
  return (
    <>
      <h1>{t(title)}</h1>
      <p>{t('page.placeholder')}</p>
    </>
  );
}
