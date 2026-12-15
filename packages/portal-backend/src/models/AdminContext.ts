import type { Context } from 'aws-lambda';

export interface AdminUserRole {
  roleName: string;
  scope: string;
}

export interface AdminContext extends Context {
  userId: string;
  email: string;
  roles: AdminUserRole[];
}
