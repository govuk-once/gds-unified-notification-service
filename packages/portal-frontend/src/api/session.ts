// Real API client for GET /v1/me (operationId: getCurrentUser).
// Returns the signed-in user's identity and role assignments from the backend.
import { apiFetch } from './client';

export interface MeRoleAssignment {
  roleName: string;
  scope: string;
}

export interface MeResult {
  userId: string;
  email: string;
  roles: MeRoleAssignment[];
}

interface MeResponse {
  Messages: Array<{ Title: string; Description: string; Level: string }>;
  Result: MeResult;
}

export const fetchCurrentUser = (signal?: AbortSignal): Promise<MeResult> =>
  apiFetch<MeResponse>('/v1/me', { signal }).then((r) => r.Result);
