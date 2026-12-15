import { ITypedRequestEvent } from '@common/middlewares';
import { observabilitySpies } from '@test/mocks';
import z from 'zod';
import { GetMe } from './handler';
import type { AdminContext } from '@portal-backend/models/AdminContext';
import type { AdminPermissionsDynamoRepository } from '@portal-backend/repositories/adminPermissionsDynamoRepository';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });

const mockRepo = {} as unknown as AdminPermissionsDynamoRepository;
const mockConfigService = {} as never;

const makeContext = (overrides: Partial<AdminContext> = {}): AdminContext =>
  ({
    awsRequestId: 'test-request-id',
    userId: 'user-sub-123',
    email: 'user@example.com',
    roles: [{ roleName: 'SUPER_ADMIN', scope: '*' }],
    ...overrides,
  }) as unknown as AdminContext;

const makeEvent = (): ITypedRequestEvent<z.infer<typeof z.any>> => ({}) as ITypedRequestEvent<z.infer<typeof z.any>>;

describe('GetMe Handler', () => {
  let instance: GetMe;

  beforeEach(() => {
    instance = new GetMe(mockConfigService, observabilitySpies(), Promise.resolve(mockRepo));
  });

  describe('getScope', () => {
    it('should return the userId from context', () => {
      // Arrange
      const context = makeContext({ userId: 'user-sub-123' });

      // Act
      const result = instance.getScope(makeEvent(), context);

      // Assert
      expect(result).toBe('user-sub-123');
    });

    it('should reflect whatever userId is in context', () => {
      // Arrange
      const context = makeContext({ userId: 'different-user-456' });

      // Act
      const result = instance.getScope(makeEvent(), context);

      // Assert
      expect(result).toBe('different-user-456');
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
