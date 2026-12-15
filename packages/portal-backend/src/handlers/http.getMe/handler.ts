import { iocGetConfigurationService, iocGetObservabilityService } from '@common';
import { type ITypedRequestEvent, type ITypedRequestResponse } from '@common/middlewares';
import { iocGetAdminPermissionsRepository } from '@portal-backend/ioc';
import type { AdminContext } from '@portal-backend/models/AdminContext';
import { Action, Resource, type Perm } from '@portal-backend/models/permissions';
import { AdminAPIHandler } from '@portal-backend/operations/adminApiHandler';
import z from 'zod';

const requestBodySchema = z.any();

const roleAssignmentSchema = z.object({
  roleName: z.string(),
  scope: z.string(),
});

const getMeResponseSchema = z.object({
  Messages: z.array(z.object({ Title: z.string(), Description: z.string(), Level: z.string() })),
  Result: z.object({
    userId: z.string(),
    email: z.string(),
    roles: z.array(roleAssignmentSchema),
  }),
});

export class GetMe extends AdminAPIHandler<typeof requestBodySchema, typeof getMeResponseSchema> {
  public operationId = 'getCurrentUser';
  public requestBodySchema = requestBodySchema;
  public responseBodySchema = getMeResponseSchema;
  public permission: Perm = [Resource.User, Action.Profile];

  public override getScope(_event: ITypedRequestEvent<unknown>, context: AdminContext): string {
    return context.userId;
  }

  public async implementation(
    _event: ITypedRequestEvent<z.infer<typeof requestBodySchema>>,
    context: AdminContext
  ): Promise<ITypedRequestResponse<z.infer<typeof getMeResponseSchema>>> {
    this.observability.logger.info('GET /v1/me', { userId: context.userId, roles: context.roles });

    return Promise.resolve({
      statusCode: 200,
      body: {
        Messages: [],
        Result: {
          userId: context.userId,
          email: context.email,
          roles: context.roles,
        },
      },
    });
  }
}

export const handler = new GetMe(
  iocGetConfigurationService(),
  iocGetObservabilityService(),
  iocGetAdminPermissionsRepository()
).handler();
