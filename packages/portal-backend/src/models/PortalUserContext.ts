import type { Context } from 'aws-lambda';

export interface RoleAssignment {
  roleName: string;
  scope: string;
}

export interface PortalUserContext extends Context {
  userId: string;
  email: string;
  roles: RoleAssignment[];
}
