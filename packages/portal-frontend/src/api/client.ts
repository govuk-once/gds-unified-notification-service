// Shared fetch wrapper for all portal API calls. Adds the Authorization: Bearer header from the
// stored Cognito ID token and normalises non-2xx responses into ApiError.
import { getIdToken } from '../auth';
import { ApiError } from '../mock-apis/types';

const API_PREFIX = '/api';

interface ApiErrorBody {
  HttpError?: string;
  Errors?: string[];
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getIdToken();
  if (!token) {
    throw new ApiError(401, 'Unauthorized', ['No session token found']);
  }

  const res = await fetch(`${API_PREFIX}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new ApiError(res.status, body.HttpError ?? res.statusText, body.Errors ?? []);
  }

  return res.json() as Promise<T>;
}
