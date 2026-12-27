// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { FunnelPage } from './FunnelPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const stages = [
  'new',
  'triaged',
  'resume_ready',
  'applied',
  'interview',
  'offer',
  'discarded',
  'rejected',
];

const board = (stage: string, history: object[] = []) =>
  Response.json({
    stages,
    jobs: [{ id: 1, title: 'Dev', company: 'Acme', stage, history }],
  });

function stub(...responses: Response[]) {
  const fetch = vi.fn();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const sent = (fetch: ReturnType<typeof stub>) => {
  const [url, init] = fetch.mock.calls[1]!;
  return { url, method: init.method, body: JSON.parse(init.body) };
};

const column = (name: string) => within(screen.getByRole('region', { name }));
const select = () =>
  screen.getByRole('combobox', { name: `${t('funnel.moveTo')} Dev` });

async function open() {
  render(<FunnelPage />);
  await screen.findByRole('heading', { name: 'Dev' });
}

test('shows the columns in order', async () => {
  stub(board('new'));
  await open();

  expect(
    screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent),
  ).toEqual([
    'New',
    'Triaged',
    'Resume ready',
    'Applied',
    'Interview',
    'Offer',
    'Discarded',
    'Rejected',
  ]);
  column('New').getByRole('heading', { name: 'Dev' });
});

test('moves with the select, reloads and keeps the focus', async () => {
  const fetch = stub(board('new'), Response.json({}), board('discarded'));
  await open();

  await userEvent.selectOptions(select(), 'discarded');

  await column('Discarded').findByRole('heading', { name: 'Dev' });
  expect(sent(fetch)).toEqual({
    url: '/api/funnel/jobs/1/stage',
    method: 'POST',
    body: { to: 'discarded' },
  });
  await waitFor(() => expect(document.activeElement).toBe(select()));
});

test('moves a dropped card, ignoring its own column', async () => {
  const fetch = stub(board('new'), Response.json({}), board('discarded'));
  await open();
  const dataTransfer = { getData: () => '1' };

  fireEvent.drop(screen.getByRole('region', { name: 'New' }), {
    dataTransfer,
  });
  expect(fetch).toHaveBeenCalledTimes(1);

  fireEvent.drop(screen.getByRole('region', { name: 'Discarded' }), {
    dataTransfer,
  });
  await column('Discarded').findByRole('heading', { name: 'Dev' });
  expect(sent(fetch).body).toEqual({ to: 'discarded' });
});

test('a refused move alerts and leaves the card in place', async () => {
  stub(
    board('new'),
    Response.json(
      { error: 'invalid_transition', from: 'new', to: 'triaged' },
      { status: 409 },
    ),
    board('new'),
  );
  await open();

  await userEvent.selectOptions(select(), 'triaged');

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Cannot move a job from New to Triaged.',
  );
  column('New').getByRole('heading', { name: 'Dev' });
});

test('a dated move needs a note and sends the date', async () => {
  const fetch = stub(
    board('resume_ready'),
    Response.json({}),
    board('applied'),
  );
  await open();
  await userEvent.selectOptions(select(), 'applied');
  const save = screen.getByRole('button', { name: t('funnel.save') });

  await userEvent.click(save);
  expect(fetch).toHaveBeenCalledTimes(1);

  const date = screen.getByLabelText<HTMLInputElement>(t('funnel.date'));
  expect(date.value).toBe(new Date().toLocaleDateString('sv-SE'));
  fireEvent.change(date, { target: { value: '2026-01-02' } });
  await userEvent.type(screen.getByLabelText(t('funnel.note')), 'via site');
  await userEvent.click(save);

  await column('Applied').findByRole('heading', { name: 'Dev' });
  expect(sent(fetch).body).toEqual({
    to: 'applied',
    date: '2026-01-02',
    note: 'via site',
  });
  expect(screen.queryByRole('form')).toBeNull();
});

test('shows a 400 message under the named field', async () => {
  const message = 'note: required';
  stub(
    board('resume_ready'),
    Response.json(
      { error: 'validation', fields: [{ field: 'note', message }] },
      { status: 400 },
    ),
  );
  await open();
  await userEvent.selectOptions(select(), 'applied');
  const note = screen.getByLabelText(t('funnel.note'));
  await userEvent.type(note, ' ');

  await userEvent.click(screen.getByRole('button', { name: t('funnel.save') }));

  expect((await screen.findByRole('alert')).textContent).toBe(message);
  expect(note.getAttribute('aria-invalid')).toBe('true');
});

test('cancel sends nothing', async () => {
  const fetch = stub(board('resume_ready'));
  await open();
  await userEvent.selectOptions(select(), 'applied');

  await userEvent.click(
    screen.getByRole('button', { name: t('funnel.cancel') }),
  );

  expect(screen.queryByRole('form')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(select());
});

test('lists the history', async () => {
  stub(
    board('applied', [
      {
        from: 'resume_ready',
        to: 'applied',
        at: '2026-01-02T00:00:00.000Z',
        note: 'via site',
      },
    ]),
  );
  await open();

  screen.getByText('Resume ready → Applied, 2026-01-02');
  screen.getByText('via site');
});
