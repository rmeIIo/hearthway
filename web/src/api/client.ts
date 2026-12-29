export class ApiError extends Error {
  override name = 'ApiError';

  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

/** The only `fetch` call in the UI. `path` starts with "/" and excludes `/api`. */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body != null) headers.set('Content-Type', 'application/json');

  const res = await fetch(`/api${path}`, { ...init, headers });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => undefined);
    throw new ApiError(res.status, res.statusText, body);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export interface ManualJob {
  apply_url: string;
  title: string;
  company: string;
  location: string;
  description: string;
}

export interface ManualJobResult {
  id: number;
  created: boolean;
  discard_reason: string | null;
}

const post = <T>(path: string, body: unknown) =>
  apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });

/** Reads a job page without saving anything. */
export const extractJob = (url: string) =>
  post<{ apply_url: string; text: string; title_guess: string }>(
    '/jobs/manual/extract',
    { url },
  );

export const createManualJob = (job: ManualJob) =>
  post<ManualJobResult>('/jobs/manual', job);

export interface ReprocessEstimate {
  calls: number;
  remaining: number;
  consent: boolean;
  configured: boolean;
  /** Sent only while the privacy notice is not accepted. */
  notice?: { provider: string; model: string; system: string; user: string };
}

export interface ReprocessSummary {
  matched: number;
  skipped: number;
  failed: number;
  stoppedBy?: string;
}

export const getReprocessEstimate = () =>
  apiFetch<ReprocessEstimate>('/matches/reprocess');

/** `calls` is the count the user saw; the server refuses any other. */
export const runReprocess = (calls: number) =>
  post<ReprocessSummary>('/matches/reprocess', { calls });
