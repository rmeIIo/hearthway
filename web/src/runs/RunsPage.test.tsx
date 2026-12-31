// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { RunsPage } from './RunsPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const entry = (source_id: string, extra: object = {}) => ({
  profile_id: 1,
  source_id,
  status: 'ok',
  attempts: 1,
  found: 2,
  new: 1,
  duplicates: 1,
  discarded: 0,
  approved: 1,
  ...extra,
});

const run = (id: number, extra: object = {}) => ({
  id,
  trigger: 'cron',
  started_at: '2026-01-01T00:00:00.000Z',
  finished_at: '2026-01-01T00:01:00.000Z',
  error: null,
  sources: [],
  ...extra,
});

function open(response: Response) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  render(<RunsPage />);
}

const rows = () => screen.getAllByRole<HTMLTableElement>('table')[0]!.rows;

test('shows counts and run errors in the row, source errors inside', async () => {
  open(
    Response.json({
      runs: [
        run(2, {
          sources: [
            entry('a', { status: 'failed', error: 'boom; again' }),
            entry('a', { profile_id: 2 }),
            entry('b', { skipped: 'blocked', skippedProfiles: 3 }),
          ],
        }),
        run(1, { error: 'persona: invalid' }),
      ],
      by_source: [{ source_id: 'a', runs: 7, failed: 3, skipped: 0 }],
    }),
  );
  await screen.findAllByRole('table');

  const cells = Array.from(rows()[1]!.cells, (cell) => cell.textContent);
  expect(cells.slice(3, 5)).toEqual(['1', '1']);
  expect(rows()[2]!.cells[5]!.textContent).toBe('persona: invalid');
  const details = rows()[1]!.querySelector('details')!;
  expect(details.open).toBe(false);
  await userEvent.click(details.querySelector('summary')!);
  expect(details.open).toBe(true);
  screen.getByText('boom; again');
  expect(details.textContent).toContain('3 profiles skipped');
  screen.getByRole('row', { name: 'a 7 3 0' });
});

test('tells a running run from an interrupted one', async () => {
  open(
    Response.json({
      runs: [
        run(2, { finished_at: null }),
        run(1, { finished_at: null, interrupted: true }),
      ],
      by_source: [],
    }),
  );
  await screen.findByRole('cell', { name: t('runs.running') });
  screen.getByRole('cell', { name: t('runs.interrupted') });
});

test('shows the empty state', async () => {
  open(Response.json({ runs: [], by_source: [] }));
  await screen.findByText(t('runs.empty'));
});

test('shows an alert when the request fails', async () => {
  open(new Response(null, { status: 500 }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    t('runs.loadError'),
  );
});

const button = () =>
  screen.getByRole<HTMLButtonElement>('button', { name: t('runs.runNow') });

const list = (...runs: object[]) => Response.json({ runs, by_source: [] });

test('starts a run and reloads the list', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(list())
    .mockResolvedValueOnce(Response.json({ started: true }, { status: 202 }))
    .mockResolvedValueOnce(list(run(1, { finished_at: null })));
  vi.stubGlobal('fetch', fetch);
  render(<RunsPage />);
  await screen.findByText(t('runs.empty'));

  await userEvent.click(button());

  await screen.findByRole('cell', { name: t('runs.running') });
  expect(fetch.mock.calls[1]).toMatchObject([
    '/api/runs',
    { method: 'POST', body: '{}' },
  ]);
  expect(button().disabled).toBe(true);
});

test.each([
  [409, 'runs.alreadyRunning'],
  [500, 'runs.startError'],
] as const)('POST answering %i shows %s', async (status, key) => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(list())
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(list()),
  );
  render(<RunsPage />);
  await screen.findByText(t('runs.empty'));

  await userEvent.click(button());

  expect((await screen.findByRole('alert')).textContent).toBe(t(key));
  expect(button().disabled).toBe(false);
});

test('an interrupted run does not disable the button', async () => {
  open(list(run(1, { finished_at: null, interrupted: true })));
  await screen.findByRole('table', { name: t('runs.bySource') });
  expect(button().disabled).toBe(false);
});
