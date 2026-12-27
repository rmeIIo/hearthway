import { Navigate, Route, Routes } from 'react-router-dom';
import { FunnelPage } from '../funnel/FunnelPage';
import { ManualJobPage } from '../jobs/ManualJobPage';
import { Layout } from './Layout';
import { NotFound } from './NotFound';
import { PlaceholderPage } from './PlaceholderPage';
import { PersonaPage } from '../persona/PersonaPage';
import { ProfilesPage } from '../profiles/ProfilesPage';

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/jobs" replace />} />
        <Route
          path="jobs"
          element={<PlaceholderPage title="page.jobs.title" />}
        />
        <Route path="jobs/new" element={<ManualJobPage />} />
        <Route path="persona" element={<PersonaPage />} />
        <Route path="funnel" element={<FunnelPage />} />
        <Route
          path="runs"
          element={<PlaceholderPage title="page.runs.title" />}
        />
        <Route path="profiles" element={<ProfilesPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
