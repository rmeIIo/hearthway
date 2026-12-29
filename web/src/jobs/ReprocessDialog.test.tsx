// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import type { ReprocessEstimate } from '../api/client';
import { t } from '../i18n';
import { ReprocessDialog } from './ReprocessDialog';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const estimate: ReprocessEstimate = {
  calls: 12,
  remaining: 20,
  consent: true,
  configured: true,
};

function open(
  initial: Partial<ReprocessEstimate> = {},
  ...responses: Response[]
) {
  const fetch = vi.fn();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetch);
  const onClose = vi.fn();
  render(
    <ReprocessDialog initial={{ ...estimate, ...initial }} onClose={onClose} />,
  );
  return { fetch, onClose };
}

const confirm = () =>
  screen.getByRole<HTMLButtonElement>('button', {
    name: t('reprocess.confirm'),
  });

test('posts only on confirm, with the count shown', async () => {
  const { fetch } = open(
    {},
    Response.json({ matched: 12, skipped: 0, failed: 0 }),
  );
  screen.getByText(/12 calls/);
  expect(fetch).not.toHaveBeenCalled();

  await userEvent.click(confirm());

  await screen.findByRole('status');
  expect(fetch.mock.calls[0]![1].method).toBe('POST');
  expect(fetch.mock.calls[0]![1].body).toBe('{"calls":12}');
});

test('cancel posts nothing', async () => {
  const { fetch, onClose } = open();

  await userEvent.click(
    screen.getByRole('button', { name: t('reprocess.cancel') }),
  );

  expect(onClose).toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test('disables confirm above the daily limit', () => {
  open({ remaining: 3 });

  expect(confirm().disabled).toBe(true);
  screen.getByText(t('reprocess.remaining').replace('{n}', '3'));
});

test('updates the count after a 409', async () => {
  const { fetch } = open(
    {},
    Response.json({ error: 'estimate_changed' }, { status: 409 }),
    Response.json({ ...estimate, calls: 13 }),
  );

  await userEvent.click(confirm());

  await screen.findByText(/13 calls/);
  expect(screen.getByRole('alert').textContent).toBe(
    t('reprocess.error.changed'),
  );
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('shows the privacy notice without consent', () => {
  const { fetch } = open({
    consent: false,
    notice: { provider: 'p', model: 'm', system: 's', user: 'u' },
  });

  screen.getByRole('heading', { name: t('privacy.title') });
  expect(fetch).not.toHaveBeenCalled();
});
