import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './Layout';
import { NotFound } from './NotFound';
import { PlaceholderPage } from './PlaceholderPage';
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
        <Route
          path="persona"
          element={<PlaceholderPage title="page.persona.title" />}
        />
        <Route
          path="funnel"
          element={<PlaceholderPage title="page.funnel.title" />}
        />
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
