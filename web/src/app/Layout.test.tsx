// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import { t } from '../i18n';
import { AppRoutes } from './routes';

afterEach(cleanup);

const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );

const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
const link = (name: string) => screen.getByRole('link', { name });

test('has landmarks and a skip link as the first tab stop', async () => {
  open('/jobs');

  screen.getByRole('banner');
  screen.getByRole('navigation', { name: t('nav.label') });
  const main = screen.getByRole('main');
  expect(main.id).toBe('main');
  expect(main.tabIndex).toBe(-1);

  await userEvent.tab();
  const skip = link(t('a11y.skipToContent'));
  expect(document.activeElement).toBe(skip);
  expect(skip.getAttribute('href')).toBe('#main');
});

test('redirects / to the jobs page', () => {
  open('/');
  expect(heading()).toBe(t('page.jobs.title'));
});

test('nav links change the page and aria-current', async () => {
  open('/jobs');

  // The profiles page fetches on mount; leave that request pending.
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  const pages = ['persona', 'funnel', 'runs', 'profiles', 'jobs'] as const;
  for (const page of pages) {
    await userEvent.click(link(t(`nav.${page}`)));

    expect(heading()).toBe(t(`page.${page}.title`));
    expect(link(t(`nav.${page}`)).getAttribute('aria-current')).toBe('page');
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(1);
  }
});

test('shows NotFound on unknown routes', () => {
  open('/nope');
  expect(heading()).toBe(t('notFound.title'));
});
