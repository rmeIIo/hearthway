import { apiFetch } from '../api/client';

export interface RunSource {
  profile_id: number;
  source_id: string;
  status: 'ok' | 'failed';
  attempts: number;
  found: number;
  new: number;
  duplicates: number;
  discarded: number;
  approved: number;
  skipped?: 'min-interval' | 'daily-limit' | 'run-limit' | 'blocked';
  skippedProfiles?: number;
  error?: string;
}

export interface RunRow {
  id: number;
  trigger: string;
  started_at: string;
  finished_at: string | null;
  /** Unfinished and started before the server: it will never finish. */
  interrupted?: boolean;
  error: string | null;
  sources: RunSource[];
}

export interface SourceTotals {
  source_id: string;
  runs: number;
  failed: number;
  skipped: number;
}

export interface RunsResponse {
  runs: RunRow[];
  by_source: SourceTotals[];
}

export const listRuns = () => apiFetch<RunsResponse>('/runs');

export const startRun = () =>
  apiFetch<{ started: true }>('/runs', { method: 'POST', body: '{}' });
