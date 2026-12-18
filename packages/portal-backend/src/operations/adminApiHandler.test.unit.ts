import { IRequestEvent, IRequestResponse } from '@common/middlewares';
import { ForbiddenError } from '@common/models/Errors/ForbiddenError';
import type { MiddlewareObj } from '@middy/core';
import type { PortalUserContext } from '@portal-backend/models/PortalUserContext';
import { Action, Resource } from '@portal-backend/models/permissions';
import type { AdminPermissionsDynamoRepository } from '@portal-backend/repositories/adminPermissionsDynamoRepository';
import { observabilitySpies } from '@test/mocks';
import z from 'zod';
import { type AccessRequirement, AdminAPIHandler } from './adminApiHandler';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });

const mockRepo = {
  getUserWithRoles: vi.fn(),
} as unknown as AdminPermissionsDynamoRepository;

const mockConfigService = {} as never;

type UserRecord = { email: string; isActive: boolean; roles: { roleName: string; scope: string }[] };

const makeUserRecord = (overrides: Partial<UserRecord> = {}): UserRecord => ({
  email: 'user@example.com',
  isActive: true,
  roles: [],
  ...overrides,
});

const makeAuthEvent = (userId?: string, pathParameters?: Record<string, string>): IRequestEvent =>
  ({
    requestContext: {
      authorizer: userId ? { claims: { sub: userId } } : {},
    },
    ...(pathParameters && { pathParameters }),
  }) as unknown as IRequestEvent;

type WithPrivate = { permissionCheckMiddleware(): MiddlewareObj<IRequestEvent, IRequestResponse, Error> };

const invokeCheck = async (
  instance: TestHandler,
  userId: string | undefined,
  user: UserRecord | null,
  pathParameters?: Record<string, string>
): Promise<PortalUserContext> => {
  // Only queue the mock when userId is present. If absent, the middleware throws before
  // calling getUserWithRoles, and an unconsumed Once value would pollute later tests.
  if (userId !== undefined) {
    vi.mocked(mockRepo.getUserWithRoles).mockResolvedValueOnce(user);
  }
  const context: Record<string, unknown> = {};
  const mw = (instance as unknown as WithPrivate).permissionCheckMiddleware();
  await mw.before!({ event: makeAuthEvent(userId, pathParameters), context } as never);
  return context as unknown as PortalUserContext;
};

class TestHandler extends AdminAPIHandler<z.ZodAny, z.ZodAny> {
  public operationId = 'TestOp';
  public requestBodySchema = z.any();
  public responseBodySchema = z.any();
  public access: AccessRequirement = {
    type: 'permission',
    permission: [Resource.User, Action.Create],
    scope: { type: 'global' },
  };

  constructor() {
    super(mockConfigService, observabilitySpies(), Promise.resolve(mockRepo));
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  public async implementation() {
    return { statusCode: 200, body: null };
  }
}

class ScopedHandler extends TestHandler {
  public access: AccessRequirement = {
    type: 'permission',
    permission: [Resource.Certificate, Action.Revoke],
    scope: { type: 'custom', select: () => 'DVLA' },
  };
}

class UserProfileHandler extends TestHandler {
  public access: AccessRequirement = {
    type: 'permission',
    permission: [Resource.User, Action.Profile],
    scope: { type: 'self' },
  };
}

class AuthenticatedOnlyHandler extends TestHandler {
  public access: AccessRequirement = { type: 'authenticated' };
}

class PathScopedHandler extends TestHandler {
  public access: AccessRequirement = {
    type: 'permission',
    permission: [Resource.Certificate, Action.Revoke],
    scope: { type: 'pathParameter', name: 'organisationID' },
  };
}

describe('AdminAPIHandler.permissionCheckMiddleware', () => {
  let handler: TestHandler;
  let scopedHandler: ScopedHandler;

  beforeEach(() => {
    handler = new TestHandler();
    scopedHandler = new ScopedHandler();
    vi.clearAllMocks();
  });

  describe('authentication', () => {
    it('should throw ForbiddenError when userId is absent from token', async () => {
      // Act / Assert
      await expect(invokeCheck(handler, undefined, null)).rejects.toThrow(ForbiddenError);
    });

    it('should throw ForbiddenError when user is not found in repository', async () => {
      // Act / Assert
      await expect(invokeCheck(handler, 'user-sub-123', null)).rejects.toThrow(ForbiddenError);
    });

    it('should throw ForbiddenError when user is inactive', async () => {
      // Arrange
      const user = makeUserRecord({ isActive: false, roles: [{ roleName: 'SUPER_ADMIN', scope: '*' }] });

      // Act / Assert
      await expect(invokeCheck(handler, 'user-sub-123', user)).rejects.toThrow(ForbiddenError);
    });
  });

  describe('context population', () => {
    it('should set userId, email, and roles on context after a successful check', async () => {
      // Arrange
      const user = makeUserRecord({ email: 'admin@example.com', roles: [{ roleName: 'SUPER_ADMIN', scope: '*' }] });

      // Act
      const ctx = await invokeCheck(handler, 'user-sub-123', user);

      // Assert
      expect(ctx.userId).toBe('user-sub-123');
      expect(ctx.email).toBe('admin@example.com');
      expect(ctx.roles).toContainEqual({ roleName: 'SUPER_ADMIN', scope: '*' });
    });

    it('should inject a SELF role scoped to the userId', async () => {
      // Arrange
      const user = makeUserRecord({ roles: [{ roleName: 'SUPER_ADMIN', scope: '*' }] });

      // Act
      const ctx = await invokeCheck(handler, 'user-sub-123', user);

      // Assert
      expect(ctx.roles).toContainEqual({ roleName: 'SELF', scope: 'user-sub-123' });
    });
  });

  describe('permission check', () => {
    it('should not throw when user has a matching role with global scope', async () => {
      // Arrange
      const user = makeUserRecord({ roles: [{ roleName: 'SUPER_ADMIN', scope: '*' }] });

      // Act
      const ctx = await invokeCheck(handler, 'user-sub-123', user);

      // Assert
      expect(ctx.userId).toBe('user-sub-123');
    });

    it('should throw ForbiddenError when user has a role without the required permission', async () => {
      // Arrange
      const user = makeUserRecord({ roles: [{ roleName: 'ADMIN', scope: '*' }] });

      // Act / Assert
      await expect(invokeCheck(handler, 'user-sub-123', user)).rejects.toThrow(ForbiddenError);
    });

    it('should throw ForbiddenError when user has no roles', async () => {
      // Arrange
      const user = makeUserRecord({ roles: [] });

      // Act / Assert
      await expect(invokeCheck(handler, 'user-sub-123', user)).rejects.toThrow(ForbiddenError);
    });

    it('should throw ForbiddenError when role scope does not match and is not global', async () => {
      // Arrange
      const user = makeUserRecord({ roles: [{ roleName: 'ADMIN', scope: 'HMRC' }] });

      // Act / Assert
      await expect(invokeCheck(scopedHandler, 'user-sub-123', user)).rejects.toThrow(ForbiddenError);
    });

    it('should not throw when role scope matches the resolved scope', async () => {
      // Arrange
      const user = makeUserRecord({ roles: [{ roleName: 'ADMIN', scope: 'DVLA' }] });

      // Act
      const ctx = await invokeCheck(scopedHandler, 'user-sub-123', user);

      // Assert
      expect(ctx.userId).toBe('user-sub-123');
    });

    it('should not throw for SUPER_ADMIN with * scope on a scoped handler', async () => {
      // Arrange
      const user = makeUserRecord({ roles: [{ roleName: 'SUPER_ADMIN', scope: '*' }] });

      // Act
      const ctx = await invokeCheck(scopedHandler, 'user-sub-123', user);

      // Assert
      expect(ctx.userId).toBe('user-sub-123');
    });

    it('should throw ForbiddenError for an unknown role name', async () => {
      // Arrange
      const user = makeUserRecord({ roles: [{ roleName: 'UNKNOWN_ROLE', scope: '*' }] });

      // Act / Assert
      await expect(invokeCheck(handler, 'user-sub-123', user)).rejects.toThrow(ForbiddenError);
    });

    it('should not throw when at least one of multiple roles satisfies the permission', async () => {
      // Arrange
      const user = makeUserRecord({
        roles: [
          { roleName: 'ADMIN', scope: '*' },
          { roleName: 'SUPER_ADMIN', scope: '*' },
        ],
      });

      // Act
      const ctx = await invokeCheck(handler, 'user-sub-123', user);

      // Assert
      expect(ctx.userId).toBe('user-sub-123');
    });
  });

  describe('SELF role', () => {
    it('should grant User.Profile access when scope resolves to the own userId', async () => {
      // Arrange
      const userHandler = new UserProfileHandler();
      const user = makeUserRecord({ roles: [] }); // no explicit roles — relies solely on injected SELF

      // Act
      const ctx = await invokeCheck(userHandler, 'user-sub-123', user);

      // Assert
      expect(ctx.userId).toBe('user-sub-123');
    });

    it('should deny access when SELF scope does not satisfy the resolved scope (different resource scope)', async () => {
      // Arrange
      const user = makeUserRecord({ roles: [] });

      // Act / Assert
      await expect(invokeCheck(scopedHandler, 'user-sub-123', user)).rejects.toThrow(ForbiddenError);
    });
  });

  describe('authenticated access', () => {
    it('should not throw for an active user with no roles', async () => {
      // Arrange
      const authHandler = new AuthenticatedOnlyHandler();
      const user = makeUserRecord({ roles: [] });

      // Act
      const ctx = await invokeCheck(authHandler, 'user-sub-123', user);

      // Assert
      expect(ctx.userId).toBe('user-sub-123');
    });

    it('should populate context even with no roles', async () => {
      // Arrange
      const authHandler = new AuthenticatedOnlyHandler();
      const user = makeUserRecord({ email: 'reader@example.com', roles: [] });

      // Act
      const ctx = await invokeCheck(authHandler, 'user-sub-123', user);

      // Assert
      expect(ctx.email).toBe('reader@example.com');
    });

    it('should still throw ForbiddenError when user is inactive', async () => {
      // Arrange
      const authHandler = new AuthenticatedOnlyHandler();
      const user = makeUserRecord({ isActive: false });

      // Act / Assert
      await expect(invokeCheck(authHandler, 'user-sub-123', user)).rejects.toThrow(ForbiddenError);
    });
  });

  describe('pathParameter scope', () => {
    it('should grant access when role scope matches the path parameter value', async () => {
      // Arrange
      const pathHandler = new PathScopedHandler();
      const user = makeUserRecord({ roles: [{ roleName: 'ADMIN', scope: 'DVLA' }] });

      // Act
      const ctx = await invokeCheck(pathHandler, 'user-sub-123', user, { organisationID: 'DVLA' });

      // Assert
      expect(ctx.userId).toBe('user-sub-123');
    });

    it('should deny access when role scope does not match the path parameter value', async () => {
      // Arrange
      const pathHandler = new PathScopedHandler();
      const user = makeUserRecord({ roles: [{ roleName: 'ADMIN', scope: 'HMRC' }] });

      // Act / Assert
      await expect(invokeCheck(pathHandler, 'user-sub-123', user, { organisationID: 'DVLA' })).rejects.toThrow(
        ForbiddenError
      );
    });

    it('should throw when the named path parameter is absent from the event', async () => {
      // Arrange
      const pathHandler = new PathScopedHandler();
      const user = makeUserRecord({ roles: [{ roleName: 'SUPER_ADMIN', scope: '*' }] });

      // Act / Assert
      await expect(invokeCheck(pathHandler, 'user-sub-123', user)).rejects.toThrow(
        "Path parameter 'organisationID' is missing from event"
      );
    });
  });
});
