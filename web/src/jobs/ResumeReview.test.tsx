// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { ResumeReview } from './ResumeReview';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const style = { bulletId: 'acme-api', message: 'too long', kind: 'style' };
const fact = { bulletId: 'acme-api', message: 'wrong number' };

const resume = (state = 'ready for review', issues: object[] = []) =>
  Response.json({
    id: 7,
    state,
    style_accepted: false,
    content: { bullets: [{ bulletId: 'acme-api', text: 'Cut 40%.' }] },
    issues,
  });

function open(...responses: Response[]) {
  const fetch = vi.fn();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetch);
  render(<ResumeReview jobId="1" />);
  return fetch;
}

const button = (name: string) => screen.findByRole('button', { name });
const field = () => screen.findByRole('textbox');
const link = () => screen.queryByRole('link', { name: t('resume.download') });

test('offers to generate when there is no resume', async () => {
  const fetch = open(
    new Response(null, { status: 404 }),
    Response.json({ status: 'ready' }),
    resume(),
  );

  await userEvent.click(await button(t('resume.generate')));

  await field();
  const [url, init] = fetch.mock.calls[1]!;
  expect([url, init.method]).toEqual(['/api/jobs/1/resume', 'POST']);
  expect(init.headers.get('Content-Type')).toBe('application/json');
});

test('says why nothing was generated', async () => {
  open(
    new Response(null, { status: 404 }),
    Response.json(
      { error: 'skipped', reason: 'no-description' },
      { status: 409 },
    ),
  );

  await userEvent.click(await button(t('resume.generate')));

  expect((await screen.findByRole('alert')).textContent).toBe(
    t('resume.skipped.no-description'),
  );
});

test('saves only the texts, then the accepted style warnings', async () => {
  const fetch = open(
    resume(),
    Response.json({ state: 'blocked', issues: [style] }),
    Response.json({ state: 'ready for review', issues: [style] }),
  );
  const box = await field();
  await userEvent.clear(box);
  await userEvent.type(box, 'Cut a lot.');
  const save = await button(t('resume.save'));
  const sent = (call: number) => JSON.parse(fetch.mock.calls[call]![1].body);

  await userEvent.click(save);

  expect(fetch.mock.calls[1]![0]).toBe('/api/resumes/7');
  expect(sent(1)).toEqual({ texts: { 'acme-api': 'Cut a lot.' } });
  screen.getByText(t('resume.state.blocked'));
  screen.getByText(t('resume.issue.style'));

  await userEvent.click(screen.getByRole('checkbox'));
  await userEvent.click(save);

  expect(sent(2)).toEqual({
    texts: { 'acme-api': 'Cut a lot.' },
    acceptStyleWarnings: true,
  });
  screen.getByText(t('resume.state.ready for review'));
});

test('a fact issue cannot be accepted and gives no download', async () => {
  open(resume('blocked', [style, fact]));
  await field();

  screen.getByText(t('resume.issue.fact'));
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(link()).toBeNull();
  expect(
    screen.queryByRole('button', { name: t('resume.createPdf') }),
  ).toBeNull();
});

test('links the download only after making the PDF', async () => {
  const fetch = open(
    resume(),
    Response.json({ path: 'x' }),
    Response.json({ state: 'ready for review', issues: [] }),
  );
  const create = await button(t('resume.createPdf'));
  expect(link()).toBeNull();

  await userEvent.click(create);

  expect(fetch.mock.calls[1]![0]).toBe('/api/resumes/7/pdf');
  expect(link()!.getAttribute('href')).toBe('/api/resumes/7/pdf');

  // Saving drops the old PDF, so the link goes with it.
  await userEvent.click(await button(t('resume.save')));

  expect(link()).toBeNull();
});
