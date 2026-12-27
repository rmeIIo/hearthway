// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { acceptPrivacyNotice } from './api';
import { PrivacyNoticeDialog } from './PrivacyNoticeDialog';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const notice = {
  provider: 'http://localhost:11434/v1',
  model: 'm1',
  system: 'Line one\n  <b>indented</b> line two',
  user: `USER ${'x'.repeat(5000)}\nEND`,
};

function open() {
  const onAccept = vi.fn();
  const onCancel = vi.fn();
  render(
    <PrivacyNoticeDialog
      notice={notice}
      onAccept={onAccept}
      onCancel={onCancel}
    />,
  );
  const button = (name: string) => screen.getByRole('button', { name });
  return { onAccept, onCancel, button };
}

test('shows provider, model and the literal texts in a modal dialog', () => {
  const { button } = open();

  const dialog = screen.getByRole('dialog', { name: t('privacy.title') });
  expect(dialog.getAttribute('aria-modal')).toBe('true');
  screen.getByText(notice.provider);
  screen.getByText(notice.model);
  expect(
    Array.from(dialog.querySelectorAll('pre'), (pre) => pre.textContent),
  ).toEqual([notice.system, notice.user]);
  expect(document.activeElement).toBe(button(t('privacy.cancel')));
});

test('confirming calls onAccept once', async () => {
  const { onAccept, onCancel, button } = open();
  await userEvent.click(button(t('privacy.accept')));
  expect(onAccept).toHaveBeenCalledTimes(1);
  expect(onCancel).not.toHaveBeenCalled();
});

test('cancelling does not call onAccept', async () => {
  const { onAccept, onCancel, button } = open();
  await userEvent.click(button(t('privacy.cancel')));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onAccept).not.toHaveBeenCalled();
});

test('accepting posts JSON, as the server requires from a browser', async () => {
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);

  await acceptPrivacyNotice();

  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe('/api/llm/privacy');
  expect(init.method).toBe('POST');
  expect(init.headers.get('content-type')).toBe('application/json');
});
