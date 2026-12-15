import { ForbiddenError } from '@common/models/Errors/ForbiddenError';
import { IRequestEvent, IRequestResponse, ITypedRequestEvent } from '@common/middlewares';
import type { MiddlewareObj } from '@middy/core';
import type { AdminContext } from '@portal-backend/models/AdminContext';
import { Action, Resource } from '@portal-backend/models/permissions';
import type { AdminPermissionsDynamoRepository } from '@portal-backend/repositories/adminPermissionsDynamoRepository';
import { observabilitySpies } from '@test/mocks';
import z from 'zod';
import { AdminAPIHandler } from './adminApiHandler';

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

const makeAuthEvent = (userId?: string): IRequestEvent =>
  ({
    requestContext: {
      authorizer: userId ? { claims: { sub: userId } } : {},
    },
  }) as unknown as IRequestEvent;

type WithPrivate = { permissionCheckMiddleware(): MiddlewareObj<IRequestEvent, IRequestResponse, Error> };

const invokeCheck = async (
  instance: TestHandler,
  userId: string | undefined,
  user: UserRecord | null
): Promise<AdminContext> => {
  // Only queue the mock when userId is present. If absent, the middleware throws before
  // calling getUserWithRoles, and an unconsumed Once value would pollute later tests.
  if (userId !== undefined) {
    vi.mocked(mockRepo.getUserWithRoles).mockResolvedValueOnce(user);
  }
  const context: Record<string, unknown> = {};
  const mw = (instance as unknown as WithPrivate).permissionCheckMiddleware();
  await mw.before!({ event: makeAuthEvent(userId), context } as never);
  return context as unknown as AdminContext;
};

class TestHandler extends AdminAPIHandler<z.ZodAny, z.ZodAny> {
  public operationId = 'TestOp';
  public requestBodySchema = z.any();
  public responseBodySchema = z.any();
  public permission = [Resource.User, Action.Create] as [Resource, Action];

  constructor() {
    super(mockConfigService, observabilitySpies(), Promise.resolve(mockRepo));
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  public async implementation() {
    return { statusCode: 200, body: null };
  }
}

class ScopedHandler extends TestHandler {
  public permission = [Resource.Certificate, Action.Revoke] as [Resource, Action];

  public override getScope(_event: ITypedRequestEvent<unknown>, _context: AdminContext): string {
    return 'DVLA';
  }
}

class UserProfileHandler extends TestHandler {
  public permission = [Resource.User, Action.Profile] as [Resource, Action];

  public override getScope(_event: ITypedRequestEvent<unknown>, context: AdminContext): string {
    return context.userId;
  }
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

    it('should not throw when role scope matches getScope()', async () => {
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
    it('should grant User.Profile access when getScope returns the own userId', async () => {
      // Arrange
      const userHandler = new UserProfileHandler();
      const user = makeUserRecord({ roles: [] }); // no explicit roles — relies solely on injected SELF

      // Act
      const ctx = await invokeCheck(userHandler, 'user-sub-123', user);

      // Assert
      expect(ctx.userId).toBe('user-sub-123');
    });

    it('should deny access when SELF scope does not satisfy getScope() (different resource scope)', async () => {
      // ScopedHandler uses getScope='DVLA'; SELF scope=userId ≠ 'DVLA'
      // Arrange
      const user = makeUserRecord({ roles: [] });

      // Act / Assert
      await expect(invokeCheck(scopedHandler, 'user-sub-123', user)).rejects.toThrow(ForbiddenError);
    });
  });
});
