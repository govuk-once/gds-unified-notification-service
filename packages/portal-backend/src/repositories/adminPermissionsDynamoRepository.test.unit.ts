import { marshall } from '@aws-sdk/util-dynamodb';
import { ParsingFailedError } from '@common/models/Errors/InternalServerError';
import { IDynamoAttributesSchema } from '@common/repositories/interfaces';
import { ConfigurationService } from '@common/services';
import { awsClientSpies, observabilitySpies } from '@test/mocks';
import SSMParameters from '@shared/ssmParameter';
import { AdminPermissionsDynamoRepository } from './adminPermissionsDynamoRepository';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });
vi.mock('@aws-sdk/util-dynamodb', { spy: true });

const usersTableAttrs = {
  name: 'mock-admin-users-table',
  hashKey: 'userId',
  rangeKey: null,
  attributes: ['userId'],
};

const roleAssignmentsTableAttrs = {
  name: 'mock-admin-role-assignments-table',
  hashKey: 'userId',
  rangeKey: 'roleAssignmentId',
  attributes: ['userId', 'roleAssignmentId'],
};

const makeUserItem = (overrides: Record<string, unknown> = {}) =>
  marshall({ userId: 'user-123', email: 'user@example.com', isActive: true, ...overrides });

const makeRoleItem = (overrides: Record<string, unknown> = {}) =>
  marshall({ userId: 'user-123', roleAssignmentId: 'ra-1', roleName: 'SUPER_ADMIN', scope: '*', ...overrides });

const dummyCapacity = { ConsumedCapacity: { ReadCapacityUnits: 1, WriteCapacityUnits: 0 } };

describe('AdminPermissionsDynamoRepository', () => {
  const observabilityMocks = observabilitySpies();
  const { dynamoDBClientMock } = awsClientSpies();
  let mockConfig: ConfigurationService;
  let instance: AdminPermissionsDynamoRepository;

  beforeEach(async () => {
    vi.resetAllMocks();

    mockConfig = {
      getParameter: vi.fn().mockResolvedValueOnce(usersTableAttrs).mockResolvedValueOnce(roleAssignmentsTableAttrs),
    } as unknown as ConfigurationService;

    instance = await AdminPermissionsDynamoRepository.create(mockConfig, observabilityMocks, dynamoDBClientMock);
  });

  describe('create', () => {
    it('should fetch both table attributes from SSM and return a repository instance', async () => {
      // Act
      const repo = await AdminPermissionsDynamoRepository.create(
        {
          getParameter: vi.fn().mockResolvedValueOnce(usersTableAttrs).mockResolvedValueOnce(roleAssignmentsTableAttrs),
        } as unknown as ConfigurationService,
        observabilityMocks,
        dynamoDBClientMock
      );

      // Assert
      expect(repo).toBeInstanceOf(AdminPermissionsDynamoRepository);
    });

    it('should request both table attribute SSM parameters', async () => {
      // Arrange
      const getParameter = vi
        .fn()
        .mockResolvedValueOnce(usersTableAttrs)
        .mockResolvedValueOnce(roleAssignmentsTableAttrs);

      // Act
      await AdminPermissionsDynamoRepository.create(
        { getParameter } as unknown as ConfigurationService,
        observabilityMocks,
        dynamoDBClientMock
      );

      // Assert
      expect(getParameter).toHaveBeenCalledWith(
        SSMParameters.Portal.Admin.UsersTable.Attributes,
        IDynamoAttributesSchema
      );
      expect(getParameter).toHaveBeenCalledWith(
        SSMParameters.Portal.Admin.RoleAssignmentsTable.Attributes,
        IDynamoAttributesSchema
      );
    });
  });

  describe('getUserWithRoles', () => {
    it('should return null when the user record does not exist', async () => {
      // Arrange
      dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({ ...dummyCapacity });
      dynamoDBClientMock.query = vi.fn().mockResolvedValueOnce({ Items: [], ...dummyCapacity });

      // Act
      const result = await instance.getUserWithRoles('user-123');

      // Assert
      expect(result).toBeNull();
    });

    it('should return a user with an empty roles array when no role assignments exist', async () => {
      // Arrange
      dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({ Item: makeUserItem(), ...dummyCapacity });
      dynamoDBClientMock.query = vi.fn().mockResolvedValueOnce({ Items: [], ...dummyCapacity });

      // Act
      const result = await instance.getUserWithRoles('user-123');

      // Assert
      expect(result).toEqual({ isActive: true, email: 'user@example.com', roles: [] });
    });

    it('should return a user with their role assignments', async () => {
      // Arrange
      dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({ Item: makeUserItem(), ...dummyCapacity });
      dynamoDBClientMock.query = vi.fn().mockResolvedValueOnce({
        Items: [makeRoleItem(), makeRoleItem({ roleAssignmentId: 'ra-2', roleName: 'ADMIN', scope: 'DVLA' })],
        ...dummyCapacity,
      });

      // Act
      const result = await instance.getUserWithRoles('user-123');

      // Assert
      expect(result?.roles).toEqual([
        { roleName: 'SUPER_ADMIN', scope: '*' },
        { roleName: 'ADMIN', scope: 'DVLA' },
      ]);
    });

    it('should return an inactive user', async () => {
      // Arrange
      dynamoDBClientMock.getItem = vi
        .fn()
        .mockResolvedValueOnce({ Item: makeUserItem({ isActive: false }), ...dummyCapacity });
      dynamoDBClientMock.query = vi.fn().mockResolvedValueOnce({ Items: [], ...dummyCapacity });

      // Act
      const result = await instance.getUserWithRoles('user-123');

      // Assert
      expect(result?.isActive).toBe(false);
    });

    it('should throw ParsingFailedError when the user record fails schema validation', async () => {
      // Arrange
      dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({
        Item: marshall({ userId: 'user-123' /* missing email, isActive */ }),
        ...dummyCapacity,
      });
      dynamoDBClientMock.query = vi.fn().mockResolvedValueOnce({ Items: [], ...dummyCapacity });

      // Act / Assert
      await expect(instance.getUserWithRoles('user-123')).rejects.toThrow(ParsingFailedError);
    });

    it('should skip a role assignment that fails schema validation and log a warning', async () => {
      // Arrange
      dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({ Item: makeUserItem(), ...dummyCapacity });
      dynamoDBClientMock.query = vi.fn().mockResolvedValueOnce({
        Items: [makeRoleItem(), marshall({ userId: 'user-123' /* missing roleAssignmentId, roleName, scope */ })],
        ...dummyCapacity,
      });

      // Act
      const result = await instance.getUserWithRoles('user-123');

      // Assert
      expect(result?.roles).toHaveLength(1);
      expect(result?.roles[0]).toEqual({ roleName: 'SUPER_ADMIN', scope: '*' });
      expect(observabilityMocks.logger.warn).toHaveBeenCalled();
    });

    it('should query role assignments using the userId as the hash key condition', async () => {
      // Arrange
      dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({ Item: makeUserItem(), ...dummyCapacity });
      dynamoDBClientMock.query = vi.fn().mockResolvedValueOnce({ Items: [], ...dummyCapacity });

      // Act
      await instance.getUserWithRoles('user-123');

      // Assert
      expect(dynamoDBClientMock.query).toHaveBeenCalledWith(
        expect.objectContaining({
          TableName: roleAssignmentsTableAttrs.name,
          ExpressionAttributeValues: expect.objectContaining({ ':userId': expect.anything() }),
        })
      );
    });
  });
});
