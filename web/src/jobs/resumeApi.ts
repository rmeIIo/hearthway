import { apiFetch, ApiError } from '../api/client';

export type ResumeState = 'draft' | 'rejected' | 'blocked' | 'ready for review';

export type SkipReason =
  | 'not-found'
  | 'no-description'
  | 'no-language'
  | 'no-eligible-bullets'
  | 'no-selection'
  | 'no-provider'
  | 'no-consent';

export interface Resume {
  id: number;
  state: ResumeState;
  style_accepted: boolean;
  content: { bullets: { bulletId: string; text: string }[] };
  issues: {
    bulletId?: string;
    message: string;
    kind?: 'style' | 'fact';
  }[];
}

/** Null when the job has no resume yet. */
export const getResume = (jobId: string) =>
  apiFetch<Resume>(`/jobs/${encodeURIComponent(jobId)}/resume`).catch(
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    },
  );

// The server refuses a POST from a browser without a JSON content type, so
// every POST sends a body.
const post = (path: string) => apiFetch(path, { method: 'POST', body: '{}' });

export const generateResume = (jobId: string) =>
  post(`/jobs/${encodeURIComponent(jobId)}/resume`);

export const saveResume = (
  id: number,
  texts: Record<string, string>,
  acceptStyleWarnings?: boolean,
) =>
  apiFetch<Pick<Resume, 'state' | 'issues'>>(`/resumes/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ texts, acceptStyleWarnings }),
  });

export const createPdf = (id: number) => post(`/resumes/${id}/pdf`);
