import { apiFetch } from '../api/client';

export const getPrivacyStatus = () =>
  apiFetch<{ accepted: boolean; provider: string; model: string }>(
    '/llm/privacy',
  );

export const acceptPrivacyNotice = () =>
  // The server rejects a browser POST that is not declared as JSON.
  apiFetch<void>('/llm/privacy', { method: 'POST', body: '{}' });
