import { IMiddleware, IRequestEvent, IRequestResponse, ITypedRequestEvent } from '@common/middlewares';
import { ForbiddenError } from '@common/models/Errors/ForbiddenError';
import { APIHandler } from '@common/operations/httpOperation';
import { ConfigurationService, ObservabilityService } from '@common/services';
import type { MiddlewareObj } from '@middy/core';
import type { PortalUserContext } from '@portal-backend/models/PortalUserContext';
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

export type ScopeSource<Body = unknown> =
  | { type: 'global' }
  | { type: 'self' }
  | { type: 'pathParameter'; name: string }
  | { type: 'body'; select: (body: Body) => string }
  | { type: 'custom'; select: (event: ITypedRequestEvent<Body>, context: PortalUserContext) => string };

export type AccessRequirement<Body = unknown> =
  { type: 'authenticated' } | { type: 'permission'; permission: Perm; scope: ScopeSource<Body> };

function resolveScope(source: ScopeSource, event: ITypedRequestEvent<unknown>, context: PortalUserContext): string {
  switch (source.type) {
    case 'global':
      return '*';
    case 'self':
      return context.userId;
    case 'pathParameter': {
      const params = (event as unknown as { pathParameters?: Record<string, string> | null }).pathParameters;
      const value = params?.[source.name];
      if (!value) throw new Error(`Path parameter '${source.name}' is missing from event`);
      return value;
    }
    case 'body':
      return source.select(event.body);
    case 'custom':
      return source.select(event, context);
  }
}

export abstract class AdminAPIHandler<
  InputSchema extends ZodType = ZodAny,
  OutputSchema extends ZodType = ZodAny,
> extends APIHandler<InputSchema, OutputSchema, typeof adminAuthorizerSchema> {
  public authorizerSchema = adminAuthorizerSchema;
  public abstract access: AccessRequirement;

  constructor(
    protected config: ConfigurationService,
    protected observability: ObservabilityService,
    protected adminPermissionsRepository: Promise<AdminPermissionsDynamoRepository>
  ) {
    super(observability);
  }

  private permissionCheckMiddleware(): MiddlewareObj<IRequestEvent, IRequestResponse, Error> {
    return {
      before: async (request): Promise<void> => {
        const userId = (request.event.requestContext.authorizer as CognitoAuthorizerClaims)?.claims?.sub;
        if (!userId) {
          throw new ForbiddenError(['User identity could not be determined from token']);
        }

        const user = await (await this.adminPermissionsRepository).getUserWithRoles(userId);
        if (!user || !user.isActive) {
          throw new ForbiddenError(['Forbidden']);
        }

        const roles = [...user.roles, { roleName: 'SELF', scope: userId }];
        (request.context as PortalUserContext).userId = userId;
        (request.context as PortalUserContext).email = user.email;
        (request.context as PortalUserContext).roles = roles;

        const access = this.access;
        if (access.type === 'authenticated') {
          return;
        }

        const scope = resolveScope(access.scope, request.event, request.context as PortalUserContext);
        const hasPermission = roles
          .filter((role) => role.scope === '*' || role.scope === scope)
          .flatMap((role) => roleDefinitions[role.roleName] ?? [])
          .some(([resource, action]) => access.permission[0] === resource && access.permission[1] === action);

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
