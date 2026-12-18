import { ITypedRequestEvent } from '@common/middlewares';
import type { PortalUserContext } from '@portal-backend/models/PortalUserContext';
import { Action, Resource } from '@portal-backend/models/permissions';
import type { AdminPermissionsDynamoRepository } from '@portal-backend/repositories/adminPermissionsDynamoRepository';
import { observabilitySpies } from '@test/mocks';
import z from 'zod';
import { GetMe } from './handler';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });

const mockRepo = {} as unknown as AdminPermissionsDynamoRepository;
const mockConfigService = {} as never;

const makeContext = (overrides: Partial<PortalUserContext> = {}): PortalUserContext =>
  ({
    awsRequestId: 'test-request-id',
    userId: 'user-sub-123',
    email: 'user@example.com',
    roles: [{ roleName: 'SUPER_ADMIN', scope: '*' }],
    ...overrides,
  }) as PortalUserContext;

const makeEvent = (): ITypedRequestEvent<z.infer<typeof z.any>> => ({}) as ITypedRequestEvent<z.infer<typeof z.any>>;

describe('GetMe Handler', () => {
  let instance: GetMe;

  beforeEach(() => {
    instance = new GetMe(mockConfigService, observabilitySpies(), Promise.resolve(mockRepo));
  });

  describe('access declaration', () => {
    it('should require User.Profile permission with self scope', () => {
      // Assert
      expect(instance.access).toEqual({
        type: 'permission',
        permission: [Resource.User, Action.Profile],
        scope: { type: 'self' },
      });
    });
  });

  describe('implementation', () => {
    it('should return 200 with userId, email and roles from context', async () => {
      // Arrange
      const roles = [{ roleName: 'SUPER_ADMIN', scope: '*' }];
      const context = makeContext({ userId: 'sub-abc', email: 'admin@example.com', roles });

      // Act
      const result = await instance.implementation(makeEvent(), context);

      // Assert
      expect(result).toEqual({
        statusCode: 200,
        body: {
          Messages: [],
          Result: {
            userId: 'sub-abc',
            email: 'admin@example.com',
            roles,
          },
        },
      });
    });

    it('should return an empty roles array when the user has no role assignments', async () => {
      // Arrange
      const context = makeContext({ roles: [] });

      // Act
      const result = await instance.implementation(makeEvent(), context);

      // Assert
      expect(result.body.Result.roles).toEqual([]);
    });

    it('should return all role assignments from context', async () => {
      // Arrange
      const roles = [
        { roleName: 'ADMIN', scope: 'DVLA' },
        { roleName: 'READER', scope: 'HMRC' },
      ];
      const context = makeContext({ roles });

      // Act
      const result = await instance.implementation(makeEvent(), context);

      // Assert
      expect(result.body.Result.roles).toEqual(roles);
    });
  });
});
