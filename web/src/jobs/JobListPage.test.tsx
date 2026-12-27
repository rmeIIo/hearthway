// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { JobListPage } from './JobListPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const job = (id: number, title: string, score: number | null) => ({
  id,
  title,
  company: 'Acme',
  location: null,
  stage: 'new',
  source_id: 'linkedin',
  score,
  discard_reason: null,
  first_seen: '2026-01-01T00:00:00.000Z',
});

const list = (jobs: object[]) =>
  Response.json({
    stages: ['new', 'discarded'],
    sources: [{ id: 'linkedin' }, { id: 'manual' }],
    threshold: 80,
    jobs,
  });

function stub(...responses: Response[]) {
  const fetch = vi.fn();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

function Search() {
  return <output>{useLocation().search}</output>;
}

const open = (path = '/jobs') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <JobListPage />
      <Search />
    </MemoryRouter>,
  );

const select = (name: 'stage' | 'source') =>
  screen.getByRole<HTMLSelectElement>('combobox', {
    name: t(`jobs.list.${name}`),
  });

test('keeps the server order and highlights from the threshold up', async () => {
  stub(list([job(1, 'At', 80), job(2, 'Below', 79), job(3, 'None', null)]));
  open();
  await screen.findByRole('table');

  const rows = screen.getAllByRole<HTMLTableRowElement>('row').slice(1);
  expect(rows.map((row) => row.cells[0]!.textContent)).toEqual([
    'At',
    'Below',
    'None',
  ]);
  expect(rows.map((row) => row.className)).toEqual(['highlight', '', '']);
  expect(screen.getAllByText(t('jobs.list.highlight'))).toHaveLength(1);
});

test('shows the discard reason', async () => {
  stub(
    list([
      {
        ...job(1, 'Dev', null),
        stage: 'discarded',
        discard_reason: 'blocklist: Acme',
      },
    ]),
  );
  open();

  await screen.findByRole('cell', { name: 'blocklist: Acme' });
});

test('a filter updates the URL and requests the filtered list', async () => {
  const fetch = stub(list([job(1, 'Dev', null)]), list([]), list([]));
  open();
  await screen.findByRole('table');

  await userEvent.selectOptions(select('stage'), 'discarded');
  await screen.findByText(t('jobs.list.empty'));
  await userEvent.selectOptions(select('source'), 'manual');

  expect(screen.getByRole('status').textContent).toBe(
    '?stage=discarded&source=manual',
  );
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/jobs',
    '/api/jobs?stage=discarded',
    '/api/jobs?stage=discarded&source=manual',
  ]);
});

test('takes the filters from the URL', async () => {
  const fetch = stub(list([]));
  open('/jobs?source=manual');
  await screen.findByText(t('jobs.list.empty'));

  expect(fetch.mock.calls[0]![0]).toBe('/api/jobs?source=manual');
  expect(select('source').value).toBe('manual');
});

test('shows an error when the request fails', async () => {
  stub(new Response(null, { status: 500 }));
  open();

  expect((await screen.findByRole('alert')).textContent).toBe(
    t('jobs.list.error'),
  );
});
