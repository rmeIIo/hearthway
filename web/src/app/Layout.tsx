import { NavLink, Outlet } from 'react-router-dom';
import { t } from '../i18n';

const links = [
  { to: '/jobs', label: 'nav.jobs' },
  { to: '/persona', label: 'nav.persona' },
  { to: '/funnel', label: 'nav.funnel' },
  { to: '/runs', label: 'nav.runs' },
  { to: '/profiles', label: 'nav.profiles' },
] as const;

export function Layout() {
  return (
    <>
      <a className="skip-link" href="#main">
        {t('a11y.skipToContent')}
      </a>
      <header className="header">
        <p className="app-name">{t('app.name')}</p>
        <nav aria-label={t('nav.label')}>
          <ul className="nav-list">
            {links.map(({ to, label }) => (
              <li key={to}>
                <NavLink to={to}>{t(label)}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </>
  );
}
