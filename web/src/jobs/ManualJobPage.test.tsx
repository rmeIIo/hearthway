// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { t, type MessageKey } from '../i18n';
import { ManualJobPage } from './ManualJobPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const url = 'https://jobs.example.com/1';

function stub(...responses: Response[]) {
  const fetch = vi.fn();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetch);
  render(
    <MemoryRouter>
      <ManualJobPage />
    </MemoryRouter>,
  );
  return fetch;
}

const sent = (fetch: ReturnType<typeof stub>, call: number) => {
  const [path, init] = fetch.mock.calls[call]!;
  return { path, body: JSON.parse(init.body) };
};

const input = (label: MessageKey) =>
  screen.getByLabelText<HTMLInputElement>(t(label));
const click = (label: MessageKey) =>
  userEvent.click(screen.getByRole('button', { name: t(label) }));
async function start(text: string) {
  await userEvent.type(input('jobs.new.input'), text);
  await click('jobs.new.continue');
}

test('reads a URL, confirms the details and saves the job', async () => {
  const fetch = stub(
    Response.json({ apply_url: url, text: 'Build', title_guess: 'Developer' }),
    Response.json(
      { id: 1, created: true, discard_reason: null },
      { status: 201 },
    ),
  );

  await start(url);
  await screen.findByRole('form', { name: t('jobs.new.details') });
  expect(sent(fetch, 0)).toEqual({
    path: '/api/jobs/manual/extract',
    body: { url },
  });
  expect(input('jobs.new.title').value).toBe('Developer');
  expect(input('jobs.new.company').value).toBe('');
  await userEvent.type(input('jobs.new.company'), 'Acme');
  await click('jobs.new.save');

  await screen.findByText(t('jobs.new.created'));
  expect(sent(fetch, 1)).toEqual({
    path: '/api/jobs/manual',
    body: {
      apply_url: url,
      title: 'Developer',
      company: 'Acme',
      location: '',
      description: 'Build',
    },
  });
});

test('asks for the text when the page cannot be read', async () => {
  stub(Response.json({ error: 'unreadable_page' }, { status: 422 }));

  await start(url);

  await screen.findByText(t('jobs.new.error.unreadable'));
  expect(input('jobs.new.input').value).toBe(url);
});

test('takes pasted text and requires a title and a company', async () => {
  const fetch = stub(
    Response.json({ id: 1, created: false, discard_reason: null }),
  );

  await start('Developer{Enter}Build things');
  expect(input('jobs.new.title').value).toBe('Developer');
  expect(input('jobs.new.description').value).toBe('Developer\nBuild things');
  expect(fetch).not.toHaveBeenCalled();

  await userEvent.clear(input('jobs.new.title'));
  await click('jobs.new.save');
  screen.getByText(t('jobs.new.error.title'));
  screen.getByText(t('jobs.new.error.company'));
  expect(fetch).not.toHaveBeenCalled();

  await userEvent.type(input('jobs.new.title'), 'Developer');
  await userEvent.type(input('jobs.new.company'), 'Acme');
  await click('jobs.new.save');

  await screen.findByText(t('jobs.new.exists'));
  const link = screen.getByRole('link', { name: t('jobs.new.viewFunnel') });
  expect(link.getAttribute('href')).toBe('/funnel');
});

test('shows why the job was discarded', async () => {
  stub(Response.json({ id: 1, created: true, discard_reason: 'blocklist: x' }));

  await start('Developer');
  await userEvent.type(input('jobs.new.company'), 'Acme');
  await click('jobs.new.save');

  await screen.findByText(`${t('jobs.new.discarded')} blocklist: x`);
});
