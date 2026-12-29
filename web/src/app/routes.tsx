import { Navigate, Route, Routes } from 'react-router-dom';
import { FunnelPage } from '../funnel/FunnelPage';
import { JobListPage } from '../jobs/JobListPage';
import { JobPage } from '../jobs/JobPage';
import { ManualJobPage } from '../jobs/ManualJobPage';
import { Layout } from './Layout';
import { NotFound } from './NotFound';
import { PersonaPage } from '../persona/PersonaPage';
import { ProfilesPage } from '../profiles/ProfilesPage';
import { RunsPage } from '../runs/RunsPage';

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/jobs" replace />} />
        <Route path="jobs" element={<JobListPage />} />
        <Route path="jobs/new" element={<ManualJobPage />} />
        <Route path="jobs/:id" element={<JobPage />} />
        <Route path="persona" element={<PersonaPage />} />
        <Route path="funnel" element={<FunnelPage />} />
        <Route path="runs" element={<RunsPage />} />
        <Route path="profiles" element={<ProfilesPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
