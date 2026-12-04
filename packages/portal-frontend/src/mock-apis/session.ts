// Stub for GET /v1/me (operationId: getCurrentUser). Swap `mockSignedInUserId` to develop screens
// as a different role (e.g. an Admin instead of the default SuperAdmin) without touching callers.
import { roleAssignments, users } from './mockData';
import { stubCall } from './stubClient';
import type { CurrentUser } from './types';

const mockSignedInUserId = 'usr-alex-morgan';

export const getCurrentUser = (signal?: AbortSignal): Promise<CurrentUser> =>
  stubCall(() => {
    const user = users.find((u) => u.UserID === mockSignedInUserId);
    if (!user) {
      throw new Error(`mockSignedInUserId '${mockSignedInUserId}' does not match any user in mockData.ts`);
    }
    return {
      ...user,
      RoleAssignments: roleAssignments.filter((r) => r.UserID === user.UserID),
    };
  }, signal);
