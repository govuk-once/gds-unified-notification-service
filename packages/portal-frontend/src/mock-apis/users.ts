// Stub for the Users tag: getUsers, createUser, getUserByID, updateUserByID, deleteUserByID,
// resendUserInvitation, resetUserMfa, disableUserByID.
import { roleAssignments, users } from './mockData';
import { conflict, genId, notFound, nowIso, paginate, stubCall } from './stubClient';
import type {
  Paginated,
  PaginationParams,
  Role,
  User,
  UserCreateRequest,
  UserStatus,
  UserUpdateRequest,
} from './types';

export interface GetUsersParams extends PaginationParams {
  search?: string;
  role?: Role;
  organisationId?: string;
  status?: UserStatus;
}

// Pure, synchronous filter+paginate — no simulated latency. Used directly by pages at build time
// to seed real initial HTML (see src/pages/users.tsx), and by getUsers below for the live, hydrated
// island refetch. Keeping this separate means both paths can never drift apart.
export const getUsersSync = (params: GetUsersParams = {}): Paginated<User> => {
  let filtered = users;

  if (params.search) {
    const q = params.search.toLowerCase();
    filtered = filtered.filter(
      (u) => `${u.GivenName} ${u.FamilyName}`.toLowerCase().includes(q) || u.Email.toLowerCase().includes(q)
    );
  }
  if (params.status) {
    filtered = filtered.filter((u) => u.Status === params.status);
  }
  if (params.role || params.organisationId) {
    const matchingUserIds = new Set(
      roleAssignments
        .filter(
          (r) =>
            (!params.role || r.Role === params.role) &&
            (!params.organisationId || r.Scope === params.organisationId || r.Scope === '*')
        )
        .map((r) => r.UserID)
    );
    filtered = filtered.filter((u) => matchingUserIds.has(u.UserID));
  }

  return paginate(filtered, params);
};

export const getUsers = (params: GetUsersParams = {}, signal?: AbortSignal): Promise<Paginated<User>> =>
  stubCall(() => getUsersSync(params), signal);

export const getUserByID = (userId: string, signal?: AbortSignal): Promise<User> =>
  stubCall(() => users.find((u) => u.UserID === userId) ?? notFound('User', userId), signal);

export const createUser = (body: UserCreateRequest, signal?: AbortSignal): Promise<User> =>
  stubCall(() => {
    if (users.some((u) => u.Email.toLowerCase() === body.Email.toLowerCase())) {
      conflict(`'${body.Email}' has already been invited`);
    }
    const created: User = {
      UserID: genId(),
      Email: body.Email,
      GivenName: body.GivenName,
      FamilyName: body.FamilyName,
      Status: 'INVITED',
      MfaConfigured: false,
      CreatedAt: nowIso(),
      InvitationSentAt: nowIso(),
      InvitationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    };
    users.push(created);
    return created;
  }, signal);

export const updateUserByID = (userId: string, body: UserUpdateRequest, signal?: AbortSignal): Promise<User> =>
  stubCall(() => {
    const existing = users.find((u) => u.UserID === userId) ?? notFound('User', userId);
    if (body.GivenName !== undefined) existing.GivenName = body.GivenName;
    if (body.FamilyName !== undefined) existing.FamilyName = body.FamilyName;
    return existing;
  }, signal);

export const deleteUserByID = (userId: string, signal?: AbortSignal): Promise<void> =>
  stubCall(() => {
    const index = users.findIndex((u) => u.UserID === userId);
    if (index === -1) {
      notFound('User', userId);
    }
    users.splice(index, 1);
  }, signal);

export const resendUserInvitation = (userId: string, signal?: AbortSignal): Promise<void> =>
  stubCall(() => {
    const existing = users.find((u) => u.UserID === userId) ?? notFound('User', userId);
    existing.InvitationSentAt = nowIso();
    existing.InvitationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    existing.Status = 'INVITED';
  }, signal);

export const resetUserMfa = (userId: string, signal?: AbortSignal): Promise<void> =>
  stubCall(() => {
    const existing = users.find((u) => u.UserID === userId) ?? notFound('User', userId);
    existing.MfaConfigured = false;
  }, signal);

export const disableUserByID = (userId: string, signal?: AbortSignal): Promise<void> =>
  stubCall(() => {
    const existing = users.find((u) => u.UserID === userId) ?? notFound('User', userId);
    existing.Status = 'DISABLED';
  }, signal);
