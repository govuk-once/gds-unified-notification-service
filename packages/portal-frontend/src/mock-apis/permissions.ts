// Stub for the Permissions tag: getUserRoles, createUserRole, deleteUserRole.
import { roleAssignments, users } from './mockData';
import { badRequest, genId, notFound, nowIso, stubCall } from './stubClient';
import type { RoleAssignment, RoleAssignmentCreateRequest } from './types';

export const getUserRoles = (userId: string, signal?: AbortSignal): Promise<RoleAssignment[]> =>
  stubCall(() => {
    if (!users.some((u) => u.UserID === userId)) {
      notFound('User', userId);
    }
    return roleAssignments.filter((r) => r.UserID === userId);
  }, signal);

export const createUserRole = (
  userId: string,
  body: RoleAssignmentCreateRequest,
  signal?: AbortSignal
): Promise<RoleAssignment> =>
  stubCall(() => {
    if (!users.some((u) => u.UserID === userId)) {
      notFound('User', userId);
    }
    if (body.Role === 'SuperAdmin' && body.Scope !== '*') {
      badRequest(["SuperAdmin can only be granted with Scope '*'"]);
    }
    const created: RoleAssignment = {
      RoleAssignmentID: genId(),
      UserID: userId,
      Role: body.Role,
      Scope: body.Scope,
      CreatedAt: nowIso(),
    };
    roleAssignments.push(created);
    return created;
  }, signal);

export const deleteUserRole = (userId: string, roleId: string, signal?: AbortSignal): Promise<void> =>
  stubCall(() => {
    const index = roleAssignments.findIndex((r) => r.UserID === userId && r.RoleAssignmentID === roleId);
    if (index === -1) {
      notFound('RoleAssignment', roleId);
    }
    roleAssignments.splice(index, 1);
  }, signal);
