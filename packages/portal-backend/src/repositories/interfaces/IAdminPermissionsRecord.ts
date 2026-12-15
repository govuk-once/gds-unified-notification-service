import z from 'zod';

export const IAdminUserSchema = z.object({
  userId: z.string(),
  email: z.string(),
  isActive: z.boolean(),
});
export type IAdminUser = z.infer<typeof IAdminUserSchema>;

export const IAdminRoleAssignmentSchema = z.object({
  userId: z.string(),
  roleAssignmentId: z.string(),
  roleName: z.string(),
  scope: z.string(),
});
export type IAdminRoleAssignment = z.infer<typeof IAdminRoleAssignmentSchema>;

export interface AdminUserWithRoles {
  isActive: boolean;
  email: string;
  roles: Array<{ roleName: string; scope: string }>;
}
