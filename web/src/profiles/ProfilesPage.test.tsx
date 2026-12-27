// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { ProfilesPage } from './ProfilesPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const profile = {
  id: 1,
  keyword: 'backend',
  location: 'Remote',
  experience_levels: ['mid'],
  remote: true,
  source_ids: [],
  enabled: true,
};

function stub(...responses: Response[]) {
  const fetch = vi.fn();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const createForm = () =>
  within(screen.getByRole('form', { name: t('profiles.new') }));

const sent = (fetch: ReturnType<typeof stub>) => {
  const [url, init] = fetch.mock.calls[1]!;
  return { url, method: init.method, body: JSON.parse(init.body) };
};

test('lists profiles', async () => {
  stub(Response.json([profile]));
  render(<ProfilesPage />);

  await screen.findByRole('heading', { name: 'backend' });
  screen.getByText(`Remote · mid · ${t('profiles.remote')}`);
  screen.getByText(t('profiles.enabled'));
});

test('creates a profile with the typed values', async () => {
  const fetch = stub(Response.json([]), Response.json(profile));
  render(<ProfilesPage />);
  await screen.findByText(t('profiles.empty'));

  const form = createForm();
  const type = (label: string, value: string) =>
    userEvent.type(form.getByLabelText(label), value);
  await type(t('profiles.keyword'), 'backend');
  await type(t('profiles.location'), 'Remote');
  await type(t('profiles.levels'), 'mid, senior');
  await userEvent.click(form.getByLabelText(t('profiles.remote')));
  await userEvent.click(
    form.getByRole('button', { name: t('profiles.create') }),
  );

  await screen.findByRole('heading', { name: 'backend' });
  expect(sent(fetch)).toEqual({
    url: '/api/search-profiles',
    method: 'POST',
    body: {
      keyword: 'backend',
      location: 'Remote',
      experience_levels: ['mid', 'senior'],
      remote: true,
      source_ids: [],
    },
  });
});

test('shows a 400 message under the named field', async () => {
  const message = 'keyword: required';
  stub(
    Response.json([]),
    Response.json(
      { error: 'validation', fields: [{ field: 'keyword', message }] },
      { status: 400 },
    ),
  );
  render(<ProfilesPage />);

  await userEvent.click(
    createForm().getByRole('button', { name: t('profiles.create') }),
  );

  await screen.findByText(message);
  const input = createForm().getByLabelText(t('profiles.keyword'));
  expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(input.parentElement!.textContent).toContain(message);
});

test('disables a profile', async () => {
  const fetch = stub(
    Response.json([profile]),
    Response.json({ ...profile, enabled: false }),
  );
  render(<ProfilesPage />);

  await userEvent.click(
    await screen.findByRole('button', {
      name: `${t('profiles.disable')} backend`,
    }),
  );

  await screen.findByText(t('profiles.disabled'));
  screen.getByRole('button', { name: `${t('profiles.enable')} backend` });
  expect(sent(fetch)).toEqual({
    url: '/api/search-profiles/1',
    method: 'PATCH',
    body: { enabled: false },
  });
});

test('moves focus into the edit form and back to the Edit button', async () => {
  stub(Response.json([profile]));
  render(<ProfilesPage />);
  const name = `${t('profiles.edit')} backend`;

  await userEvent.click(await screen.findByRole('button', { name }));
  const form = within(screen.getByRole('form', { name }));
  expect(document.activeElement).toBe(
    form.getByLabelText(t('profiles.keyword')),
  );

  await userEvent.click(
    form.getByRole('button', { name: t('profiles.cancel') }),
  );
  expect(document.activeElement).toBe(screen.getByRole('button', { name }));
});
