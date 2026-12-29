// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { PersonaPage } from './PersonaPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const data = {
  persona: {
    schema_version: 1,
    identity: { name: 'Ada Example', headline: 'Backend developer' },
    contact: { email: 'ada@example.com' },
    links: [
      { label: 'Site', url: 'https://example.com' },
      { label: 'Code', url: 'https://code.example.com' },
    ],
    languages: ['en'],
    target: { role: 'Developer', level: 'senior' },
    sensitive_fields: ['contact.email', 'identity.headline'],
  },
  preferences: {
    schema_version: 1,
    location: 'Exampleville',
    remote: 'any',
    level: ['mid', 'senior'],
    blocklist: [],
    allowlist: [],
    weights: {
      required_skills: 40,
      desired_skills: 20,
      seniority: 20,
      domain: 10,
      location: 10,
    },
  },
  skills: {
    schema_version: 1,
    skills: [{ name: 'SQL', level: 4, evidence: ['acme-api'] }],
  },
  experiences: [
    {
      schema_version: 1,
      slug: 'acme',
      company: 'Acme',
      role: { en: 'Developer' },
      period: { start: '2022-03', end: 'present' },
      bullets: [
        {
          id: 'acme-api',
          tags: ['api'],
          text: { en: 'Built the API.' },
          metric: 'PENDING',
          origin: 'user',
          confirmed: true,
        },
      ],
    },
  ],
};

const loaded = () => Response.json({ data, personaVersion: 'v1' });
const missing = () => Response.json({ error: 'no_persona' }, { status: 404 });
const invalid = (file: string, path: string, message: string) =>
  Response.json(
    { error: 'invalid_persona', issues: [{ file, path, message }] },
    { status: 422 },
  );

let llm = { configured: true, personaAssist: true };
afterEach(() => (llm = { configured: true, personaAssist: true }));

// The status request is answered apart, so it is not among the mock's calls.
function stub(...responses: Response[]) {
  const fetch = vi.fn();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
    url === '/api/llm/status'
      ? Promise.resolve(Response.json(llm))
      : fetch(url, init),
  );
  return fetch;
}

const sent = (fetch: ReturnType<typeof stub>) => {
  const [url, init] = fetch.mock.calls[1]!;
  return { url, method: init.method, body: JSON.parse(init.body) };
};

async function open() {
  render(<PersonaPage />);
  await screen.findByRole('form');
}

const input = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const sensitive = (label: string) =>
  input(`${label}: ${t('persona.sensitive')}`);
const save = () =>
  userEvent.click(screen.getByRole('button', { name: t('persona.save') }));

test('without a persona shows an empty form and sends the defaults', async () => {
  const fetch = stub(missing(), loaded());
  await open();
  expect(input(t('persona.name')).value).toBe('');
  expect(screen.queryByRole('alert')).toBeNull();

  await save();

  await screen.findByText(t('persona.saved'));
  expect(sent(fetch)).toMatchObject({
    url: '/api/persona',
    method: 'PUT',
    body: {
      persona: {
        contact: { email: '', phone: '', address: '', documents: '' },
      },
      preferences: { remote: 'any', weights: data.preferences.weights },
      experiences: [],
    },
  });
  expect(input(t('persona.name')).value).toBe('Ada Example');
});

test('prefills the loaded persona', async () => {
  stub(loaded());
  await open();

  expect(input(t('persona.name')).value).toBe('Ada Example');
  expect(input(t('persona.level')).value).toBe('mid, senior');
  expect(sensitive(t('persona.email')).checked).toBe(true);
  expect(sensitive(t('persona.phone')).checked).toBe(false);
});

test('sends every contact key and keeps what the form does not edit', async () => {
  const fetch = stub(loaded(), loaded());
  await open();
  await userEvent.click(sensitive(t('persona.email')));

  await save();

  await screen.findByText(t('persona.saved'));
  const { body } = sent(fetch);
  expect(body.persona.contact.phone).toBe('');
  expect(body.persona.sensitive_fields).toEqual(['identity.headline']);
  expect(body.skills.skills).toEqual(data.skills.skills);
  expect(body.experiences).toEqual(
    data.experiences.map((e) => ({ ...e, schema_version: undefined })),
  );
});

test('shows the weights message on the group and keeps the values', async () => {
  const message = 'must sum to 100, got 90';
  const fetch = stub(loaded(), invalid('preferences.yaml', 'weights', message));
  await open();
  const domain = input(t('persona.weight.domain'));
  await userEvent.clear(domain);
  screen.getByText(`${t('persona.total')}: 90`);

  await save();

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toBe(message);
  expect(alert.closest('fieldset')!.name).toBe('preferences.yaml:weights');
  expect(domain.value).toBe('');
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('marks and focuses the invalid field', async () => {
  stub(missing(), invalid('persona.yaml', 'identity.name', 'Too small'));
  await open();

  await save();

  await screen.findByText('Too small');
  const name = input(t('persona.name'));
  expect(name.getAttribute('aria-invalid')).toBe('true');
  expect(document.activeElement).toBe(name);
});

test('shows an issue without a path as a form alert', async () => {
  stub(missing(), invalid('experiences', '', 'must be an array'));
  await open();

  await save();

  expect((await screen.findByRole('alert')).textContent).toBe(
    'must be an array',
  );
});

test('shows a network failure on save', async () => {
  stub(missing()).mockRejectedValueOnce(new TypeError('offline'));
  await open();

  await save();

  expect((await screen.findByRole('alert')).textContent).toBe(
    t('persona.error.save'),
  );
});

test('a load failure shows no form', async () => {
  stub(new Response(null, { status: 500 }));
  render(<PersonaPage />);

  await screen.findByText(t('persona.error.load'));
  expect(screen.queryByRole('form')).toBeNull();
});

test('adding and removing a link row keeps the others', async () => {
  stub(loaded());
  await open();

  await userEvent.click(
    screen.getByRole('button', { name: t('persona.link.add') }),
  );
  await userEvent.click(
    screen.getByRole('button', { name: `${t('persona.link.remove')} 1` }),
  );

  expect(input(`${t('persona.link.label')} 1`).value).toBe('Code');
  expect(input(`${t('persona.link.label')} 2`).value).toBe('');
});

test('does not send link rows missing a label or url', async () => {
  const fetch = stub(loaded(), loaded());
  await open();
  const add = screen.getByRole('button', { name: t('persona.link.add') });
  await userEvent.click(add);
  await userEvent.click(add);
  await userEvent.click(add);
  await userEvent.type(input(`${t('persona.link.label')} 4`), 'Only label');
  await userEvent.type(input(`${t('persona.link.url')} 5`), 'https://only.url');

  await save();

  await screen.findByText(t('persona.saved'));
  expect(sent(fetch).body.persona.links).toEqual(data.persona.links);
});

const type = (label: string, value: string) =>
  userEvent.type(input(label), value);
const click = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));
const check = (label: string) => userEvent.click(input(label));

test('sends a new experience with a suggested slug', async () => {
  const fetch = stub(missing(), loaded());
  await open();
  await click(t('persona.experience.add'));
  await type(`${t('persona.experience.company')} 1`, 'Ação Co');
  fireEvent.change(input(`${t('persona.experience.start')} 1`), {
    target: { value: '2022-03' },
  });
  await check(`${t('persona.experience.present')} 1`);
  await type(`${t('persona.experience.role.en')} 1`, 'Developer');
  await click(`${t('persona.bullet.add')} 1`);
  await type(`${t('persona.bullet.text.en')} 1.1`, 'Did it.');
  await check(`${t('persona.bullet.pending')} 1.1`);

  await save();

  await screen.findByText(t('persona.saved'));
  expect(sent(fetch).body.experiences).toEqual([
    {
      slug: 'acao-co-2022-03',
      company: 'Ação Co',
      role: { en: 'Developer' },
      period: { start: '2022-03', end: 'present' },
      bullets: [
        {
          id: 'acao-co-2022-03-1',
          tags: [],
          text: { en: 'Did it.' },
          metric: null,
          origin: 'user',
          confirmed: false,
        },
      ],
    },
  ]);
});

test('changing the origin keeps confirmed', async () => {
  stub(loaded());
  await open();

  await userEvent.selectOptions(
    screen.getByLabelText(`${t('persona.bullet.origin')} 1.1`),
    'ai',
  );

  expect(input(`${t('persona.bullet.confirmed')} 1.1`).checked).toBe(true);
});

test('renaming or removing a bullet updates skills evidence', async () => {
  const fetch = stub(loaded(), loaded());
  await open();
  const id = input(`${t('persona.bullet.id')} 1.1`);
  await userEvent.clear(id);
  await userEvent.type(id, 'renamed');

  await save();

  await screen.findByText(t('persona.saved'));
  expect(sent(fetch).body.skills.skills[0].evidence).toEqual(['renamed']);
  expect(sent(fetch).body.experiences[0].bullets[0]).not.toHaveProperty(
    'evidenceId',
  );

  fetch.mockResolvedValueOnce(loaded());
  await click(`${t('persona.bullet.remove')} 1.1`);
  await save();

  const body = JSON.parse(fetch.mock.calls[2]![1].body);
  expect(body.skills.skills[0].evidence).toEqual([]);
  expect(body.experiences[0].bullets).toEqual([]);
});

test('shows a metric issue on the metric field', async () => {
  stub(
    loaded(),
    invalid('experiences/acme.md', 'bullets.0.metric', 'not a number'),
  );
  await open();
  await check(`${t('persona.bullet.pending')} 1.1`);

  await save();

  await screen.findByText('not a number');
  const metric = input(`${t('persona.bullet.metric')} 1.1`);
  expect(metric.getAttribute('aria-invalid')).toBe('true');
});

test('keeps an experience typed while a save is pending', async () => {
  const fetch = stub(loaded());
  let respond!: (response: Response) => void;
  fetch.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)));
  await open();
  await save();
  await type(`${t('persona.experience.company')} 1`, ' Inc');

  await act(async () => respond(loaded()));

  expect(input(`${t('persona.experience.company')} 1`).value).toBe('Acme Inc');
});

const loadExample = () =>
  userEvent.click(
    screen.getByRole('button', { name: t('persona.example.load') }),
  );

test('fills the form with the example after confirming, without saving', async () => {
  const fetch = stub(missing(), loaded());
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  await open();

  await loadExample();

  await screen.findByText(t('persona.example.loaded'));
  expect(input(t('persona.name')).value).toBe('Ada Example');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1]![0]).toBe('/api/persona/example');
  expect(fetch.mock.calls[1]![1]?.method).toBeUndefined();
});

test('cancelling the example keeps the typed values and fetches nothing', async () => {
  const fetch = stub(missing());
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  await open();
  await userEvent.type(input(t('persona.name')), 'Grace');

  await loadExample();

  expect(input(t('persona.name')).value).toBe('Grace');
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('a failed example load alerts and keeps the form', async () => {
  stub(loaded(), new Response(null, { status: 500 }));
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  await open();
  await userEvent.type(input(t('persona.name')), ' edited');

  await loadExample();

  expect((await screen.findByRole('alert')).textContent).toBe(
    t('persona.example.error'),
  );
  expect(input(t('persona.name')).value).toBe('Ada Example edited');
});

const drafted = () =>
  Response.json({
    draft: {
      contact: { phone: '123' },
      experiences: [
        {
          slug: 'globex-2020-01',
          company: 'Globex',
          role: { en: 'Developer' },
          period: { start: '2020-01', end: '2021-01' },
          bullets: ['globex-1', 'globex-2'].map((id) => ({
            id,
            tags: [],
            text: { en: id },
            metric: 'PENDING',
            origin: 'ai',
            confirmed: false,
          })),
        },
      ],
      skills: [],
    },
  });
const consentRequired = () =>
  Response.json(
    {
      error: 'privacy_notice_required',
      notice: {
        provider: 'http://llm.test',
        model: 'm1',
        system: 'system prompt',
        user: 'masked text',
      },
    },
    { status: 409 },
  );

async function generate() {
  await type(t('persona.assist.text'), 'old resume');
  await click(t('persona.assist.generate'));
}

test.each([
  [{ configured: false, personaAssist: true }, 'noProvider'],
  [{ configured: true, personaAssist: false }, 'disabled'],
] as const)('shows the assistant unavailable for %o', async (state, key) => {
  llm = state;
  const fetch = stub(loaded());
  await open();

  await screen.findByText(t(`persona.assist.${key}`));
  expect(input(t('persona.assist.text')).disabled).toBe(true);
  expect(
    screen.getByRole<HTMLButtonElement>('button', {
      name: t('persona.assist.generate'),
    }).disabled,
  ).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('adds the draft for review and saves without the discarded item', async () => {
  const fetch = stub(loaded(), drafted(), loaded());
  await open();

  await generate();

  await screen.findByText(t('persona.assist.added'));
  expect(sent(fetch)).toEqual({
    url: '/api/persona/draft',
    method: 'POST',
    body: { text: 'old resume' },
  });
  expect(input(`${t('persona.bullet.origin')} 2.1`).value).toBe('ai');
  expect(input(`${t('persona.bullet.confirmed')} 2.1`).checked).toBe(false);

  await click(`${t('persona.bullet.remove')} 2.2`);
  await save();

  await screen.findByText(t('persona.saved'));
  const body = JSON.parse(fetch.mock.calls[2]![1].body);
  expect(body.persona.contact.phone).toBe('123');
  expect(body.experiences[1].bullets).toEqual([
    expect.objectContaining({
      id: 'globex-1',
      origin: 'ai',
      confirmed: false,
    }),
  ]);
});

test('accepting the privacy notice records it and generates again', async () => {
  const fetch = stub(
    loaded(),
    consentRequired(),
    new Response(null, { status: 204 }),
    drafted(),
  );
  await open();
  await generate();
  await screen.findByText('masked text');

  await click(t('privacy.accept'));

  await screen.findByText(t('persona.assist.added'));
  expect(fetch.mock.calls.slice(1).map(([url]) => url)).toEqual([
    '/api/persona/draft',
    '/api/llm/privacy',
    '/api/persona/draft',
  ]);
});

test('cancelling the privacy notice leaves the form as it was', async () => {
  const fetch = stub(loaded(), consentRequired());
  await open();
  await generate();
  await screen.findByText('masked text');

  await click(t('privacy.cancel'));

  expect(screen.queryByText('masked text')).toBeNull();
  expect(
    screen.queryByLabelText(`${t('persona.experience.company')} 2`),
  ).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each([
  [413, 'text_too_large', 'tooLarge'],
  [422, 'llm_output_invalid', 'output'],
  [429, 'llm_limit_reached', 'limit'],
  [500, 'internal_error', 'generate'],
] as const)('shows a %i and keeps the text', async (status, error, key) => {
  stub(loaded(), Response.json({ error }, { status }));
  await open();

  await generate();

  expect((await screen.findByRole('alert')).textContent).toBe(
    t(`persona.assist.error.${key}`),
  );
  expect(input(t('persona.assist.text')).value).toBe('old resume');
});
