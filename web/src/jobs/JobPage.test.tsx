// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { JobPage } from './JobPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const job = {
  id: 1,
  title: 'Dev',
  company: 'Acme',
  location: 'Remote',
  stage: 'new',
  source_id: 'linkedin',
  description: 'Build <b>things</b>.',
  apply_url: 'https://x.test/apply',
  discard_reason: null,
  first_seen: '2026-01-01T00:00:00.000Z',
};

const scores = {
  required_skills: 90,
  desired_skills: 50,
  seniority: 80,
  domain: 60,
  location: 100,
};

const match = (capped = false, gaps: object[] = []) => ({
  score: 70,
  breakdown: {
    criteria: scores,
    weights: scores,
    contributions: scores,
    ceiling: 70,
    capped,
  },
  gaps,
  model: 'm1',
  created_at: '2026-01-02',
});

function open(response: Response) {
  // Every call after the job finds no resume.
  const fetch = vi
    .fn()
    .mockImplementation(async () => new Response(null, { status: 404 }))
    .mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetch);
  render(
    <MemoryRouter initialEntries={['/jobs/1']}>
      <Routes>
        <Route path="jobs/:id" element={<JobPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return fetch;
}

const show = async (changes: object = {}, result: object | null = null) => {
  const fetch = open(
    Response.json({
      threshold: 80,
      job: { ...job, ...changes },
      match: result,
    }),
  );
  await screen.findByRole('heading', { level: 1, name: 'Dev' });
  return fetch;
};

const applyLink = () =>
  screen.queryByRole('link', { name: t('jobs.detail.apply') });

test('renders the job and says when it is not scored', async () => {
  const fetch = await show();
  expect(fetch.mock.calls[0]![0]).toBe('/api/jobs/1');
  for (const text of ['Acme', 'Remote', 'linkedin', '2026-01-01']) {
    screen.getByText(text);
  }
  screen.getByText(t('funnel.stage.new'));
  screen.getByText('Build <b>things</b>.');
  screen.getByText(t('jobs.detail.notScored'));
});

test('shows each criterion, the gaps and the capped note', async () => {
  await show(
    {},
    match(true, [{ requirement: 'Go $&', kind: 'required', reason: 'none' }]),
  );
  screen.getByRole('row', {
    name: `${t('persona.weight.desired_skills')} 50 50 50`,
  });
  screen.getByText(t('jobs.detail.capped').replace('{ceiling}', '70'));
  screen.getByText('The job asks for Go $&');
  screen.getByText('none');
});

test('says when there are no gaps and no cap', async () => {
  await show({}, match());
  screen.getByText(t('jobs.detail.noGaps'));
  expect(
    screen.queryByText(t('jobs.detail.capped').replace('{ceiling}', '70')),
  ).toBeNull();
});

test('the apply link opens a new tab and changes nothing', async () => {
  const fetch = await show();
  const link = applyLink()!;
  expect(link.getAttribute('href')).toBe('https://x.test/apply');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toContain('noopener');
  // jsdom cannot navigate.
  link.addEventListener('click', (event) => event.preventDefault());
  await screen.findByRole('button', { name: t('resume.generate') });

  await userEvent.click(link);

  // The job and its resume, nothing for the click.
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each(['', 'javascript:alert(1)', null])(
  'has no apply link for %j',
  async (apply_url) => {
    await show({ apply_url });
    expect(applyLink()).toBeNull();
  },
);

test.each([
  [404, 'jobs.detail.notFound'],
  [500, 'jobs.detail.error'],
] as const)('shows a message for a %i', async (status, key) => {
  open(new Response(null, { status }));
  expect((await screen.findByRole('alert')).textContent).toBe(t(key));
});
