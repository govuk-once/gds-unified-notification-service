import { IMiddleware, IRequestEvent, IRequestResponse, ITypedRequestEvent } from '@common/middlewares';
import { ForbiddenError } from '@common/models/Errors/ForbiddenError';
import { APIHandler } from '@common/operations/httpOperation';
import { ConfigurationService, ObservabilityService } from '@common/services';
import type { MiddlewareObj } from '@middy/core';
import type { AdminContext } from '@portal-backend/models/AdminContext';
import { type Perm, roleDefinitions } from '@portal-backend/models/permissions';
import type { AdminPermissionsDynamoRepository } from '@portal-backend/repositories/adminPermissionsDynamoRepository';
import type { ZodAny, ZodType } from 'zod';
import z from 'zod';

type CognitoAuthorizerClaims = { claims?: { sub?: string } };

export const adminAuthorizerSchema = z.object({
  claims: z.object({
    sub: z.string(),
    email: z.string(),
  }),
});

export abstract class AdminAPIHandler<
  InputSchema extends ZodType = ZodAny,
  OutputSchema extends ZodType = ZodAny,
> extends APIHandler<InputSchema, OutputSchema, typeof adminAuthorizerSchema> {
  public authorizerSchema = adminAuthorizerSchema;
  public abstract permission: Perm;

  constructor(
    protected config: ConfigurationService,
    protected observability: ObservabilityService,
    protected adminPermissionsRepository: Promise<AdminPermissionsDynamoRepository>
  ) {
    super(observability);
  }

  /**
   * Returns the scope to match against role assignments.
   * Default is '*' (global — only roles with scope '*' satisfy the check).
   * Override to narrow scope, e.g. return event.pathParameters.organisationID.
   */
  public getScope(_event: ITypedRequestEvent<unknown>, _context: AdminContext): string {
    return '*';
  }

  private permissionCheckMiddleware(): MiddlewareObj<IRequestEvent, IRequestResponse, Error> {
    return {
      before: async (request): Promise<void> => {
        // Get profile details from authorizer
        const claims = (request.event.requestContext.authorizer as CognitoAuthorizerClaims)?.claims;
        const userId = claims?.sub;
        if (!userId) {
          throw new ForbiddenError(['User identity could not be determined from token']);
        }

        // Fetch permissions
        const user = await (await this.adminPermissionsRepository).getUserWithRoles(userId);
        if (!user || !user.isActive) {
          throw new ForbiddenError(['Forbidden']);
        }

        // Populate context before the permission check so getScope() overrides can read context fields
        const roles = [...user.roles, { roleName: 'SELF', scope: userId }];
        (request.context as AdminContext).userId = userId;
        (request.context as AdminContext).email = user.email;
        (request.context as AdminContext).roles = roles;

        // Perform permission check
        const scope = this.getScope(request.event, request.context as AdminContext);
        const hasPermission = roles
          .filter((role) => role.scope === '*' || role.scope === scope)
          .flatMap((role) => roleDefinitions[role.roleName] ?? [])
          .some(([resource, action]) => this.permission[0] === resource && this.permission[1] === action);

        if (!hasPermission) {
          throw new ForbiddenError(['Insufficient permissions for this operation']);
        }
      },
    };
  }

  protected validationMiddlewares(middy: IMiddleware): IMiddleware {
    return super.validationMiddlewares(middy).use(this.permissionCheckMiddleware());
  }
}
