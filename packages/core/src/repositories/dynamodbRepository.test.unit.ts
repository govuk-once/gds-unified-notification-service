import { marshall } from '@aws-sdk/util-dynamodb';
import { ServiceMisconfigurationError } from '@common/models/Errors/InternalServerError';
import { GroupStoreDynamoRepository } from '@common/repositories/groupStoreDynamoRepository';
import { NotificationsDynamoRepository } from '@common/repositories/notificationsDynamoRepository';
import {
  iocSpies,
  mockAWSClientsExpectedBehaviour,
  mockIMessageRecord,
  mockIProcessedMessage,
  mockIProcessedMessage_SetNotificationID,
  mockServicesExpectedBehaviour,
} from '@test/mocks';

// The base class is abstract which makes it hard to test it alone.
// Creates two classes that implements this abstract class:
// 1. NotificationDynamoRepository (no sort key)
// 2. GroupStoreDynamoRepository (with sort key)

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });
vi.mock('@aws-sdk/util-dynamodb', { spy: true });

vi.mock('@common/services', { spy: true });
describe('DynamodbRepository', async () => {
  let notificationsInstance: NotificationsDynamoRepository;
  let groupStoreInstance: GroupStoreDynamoRepository;

  const updateResponse = {
    ConsumedCapacity: {
      ReadCapacityUnits: 1,
      WriteCapacityUnits: 1,
    },
  };
  const messageRecord = mockIMessageRecord(mockIProcessedMessage());

  // Initialise mock services
  const { observabilityMocks, awsClientMocks, serviceMocks } = await iocSpies();

  beforeEach(async () => {
    vi.resetAllMocks();

    // Mock SSM store and service responses
    mockServicesExpectedBehaviour(serviceMocks);
    mockAWSClientsExpectedBehaviour(awsClientMocks);

    notificationsInstance = await NotificationsDynamoRepository.create(
      serviceMocks.configurationServiceMock,
      observabilityMocks,
      awsClientMocks.dynamoDBClientMock
    );

    groupStoreInstance = await GroupStoreDynamoRepository.create(
      serviceMocks.configurationServiceMock,
      observabilityMocks,
      awsClientMocks.dynamoDBClientMock
    );
  });

  describe('appendToList', () => {
    const listKey = 'Events';
    const item = [{ Event: 'SENT' }];
    it('should update the record using list_append expression', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockResolvedValueOnce(updateResponse);

      // Act
      await notificationsInstance.appendToList(messageRecord.NotificationID, listKey, item);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.updateItem).toHaveBeenCalledExactlyOnceWith({
        TableName: 'mockNotificationsDynamoRepositoryName',
        Key: marshall({ NotificationID: messageRecord.NotificationID }),
        UpdateExpression: 'SET #attr = list_append(#attr, :value)',
        ExpressionAttributeNames: { '#attr': listKey },
        ExpressionAttributeValues: marshall({ ':value': item }),
      });
    });

    it('should log and throw an error if the request fails', async () => {
      // Arrange
      const error = new Error('Connection Failure');
      awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockRejectedValueOnce(error);

      //Act
      const result = notificationsInstance.appendToList(messageRecord.NotificationID, listKey, item);

      // Assert
      await expect(result).rejects.toThrow(error);
      expect(observabilityMocks.logger.error).toHaveBeenCalledExactlyOnceWith('Failure in updating record table', {
        tableName: 'mockNotificationsDynamoRepositoryName',
        error: error.message,
        params: {
          TableName: 'mockNotificationsDynamoRepositoryName',
          Key: marshall({ NotificationID: messageRecord.NotificationID }),
          UpdateExpression: 'SET #attr = list_append(#attr, :value)',
          ExpressionAttributeNames: { '#attr': listKey },
          ExpressionAttributeValues: marshall({ ':value': item }),
        },
        listKey: listKey,
        item: item,
      });
    });
  });

  describe('deleteRecord', () => {
    const notificationID = messageRecord.NotificationID;
    const groupID = 'groupID';

    it('should call deleteItem with just the partition key when no sort key is configured', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.deleteItem = vi.fn().mockResolvedValueOnce({});

      // Act
      await notificationsInstance.deleteRecord(notificationID);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.deleteItem).toHaveBeenCalledExactlyOnceWith({
        TableName: 'mockNotificationsDynamoRepositoryName',
        Key: marshall({ NotificationID: notificationID }),
        ReturnConsumedCapacity: 'TOTAL',
      });
    });

    it('should throw ServiceMisconfigurationError when a sort key is provided for a table with no sort key', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.deleteItem = vi.fn().mockResolvedValueOnce({});

      // Act
      const result = notificationsInstance.deleteRecord(notificationID, 'unexpected-sort-key');

      // Assert
      await expect(result).rejects.toThrow(
        new ServiceMisconfigurationError(['A sort key value has been used for a table with no sort key'])
      );
      expect(awsClientMocks.dynamoDBClientMock.deleteItem).not.toHaveBeenCalledOnce();
    });

    it('should throw ServiceMisconfigurationError when the table requires a sort key but none is provided', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.deleteItem = vi.fn().mockResolvedValueOnce({});

      // Act
      const result = groupStoreInstance.deleteRecord(notificationID);

      // Assert
      await expect(result).rejects.toThrow(
        new ServiceMisconfigurationError(['Table requires a sort key to delete record, but none was provided'])
      );
      expect(awsClientMocks.dynamoDBClientMock.deleteItem).not.toHaveBeenCalledOnce();
    });

    it('should include the partition key and sort key when the table has a sort key', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.deleteItem = vi.fn().mockResolvedValueOnce({});

      // Act
      await groupStoreInstance.deleteRecord(notificationID, groupID);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.deleteItem).toHaveBeenCalledExactlyOnceWith({
        TableName: 'mockGroupStoreDynamoRepositoryName',
        Key: marshall({ GroupID: notificationID, PushID: groupID }),
        ReturnConsumedCapacity: 'TOTAL',
      });
    });

    it('should log and rethrow an error if the request fails', async () => {
      // Arrange
      const error = new Error('Connection failure');
      awsClientMocks.dynamoDBClientMock.deleteItem = vi.fn().mockRejectedValueOnce(error);

      // Act
      const result = notificationsInstance.deleteRecord(notificationID);

      // Assert
      await expect(result).rejects.toThrow(error);
      expect(observabilityMocks.logger.error).toHaveBeenCalledExactlyOnceWith('Failure in deleting record in table', {
        tableName: 'mockNotificationsDynamoRepositoryName',
        error: error.message,
        key: 'NotificationID',
      });
    });
  });

  describe('getRecordsQuery', () => {
    const messageRecord = mockIMessageRecord(mockIProcessedMessage());
    const filter = { field: 'NotificationID', value: '123' };

    it('should query with a key condition expression when a filter is provided', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.query = vi
        .fn()
        .mockResolvedValueOnce({ Items: [marshall(messageRecord, { removeUndefinedValues: true })] });

      // Act
      const result = await notificationsInstance.getRecordsQuery(filter);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.query).toHaveBeenCalledExactlyOnceWith({
        TableName: 'mockNotificationsDynamoRepositoryName',
        KeyConditionExpression: 'NotificationID = :filterValue',
        ExpressionAttributeValues: marshall({ ':filterValue': filter.value }),
        IndexName: undefined,
        ReturnConsumedCapacity: 'TOTAL',
      });
      expect(result).toEqual([messageRecord]);
    });

    it('should return an empty array when no items are found', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.query = vi.fn().mockResolvedValueOnce({ Items: [] });

      // Act
      const result = await notificationsInstance.getRecordsQuery(filter);

      // Assert
      expect(result).toEqual([]);
    });

    it('should not log a pagination warning when the results fit in a single page', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.query = vi
        .fn()
        .mockResolvedValueOnce({ Items: [marshall(messageRecord, { removeUndefinedValues: true })] });

      // Act
      await notificationsInstance.getRecordsQuery(filter);

      // Assert
      expect(observabilityMocks.logger.warn).not.toHaveBeenCalled();
    });

    it('should request every page and return the items from all pages when results are paginated', async () => {
      // Arrange
      const secondRecord = mockIMessageRecord(mockIProcessedMessage_SetNotificationID('456'));
      const thirdRecord = mockIMessageRecord(mockIProcessedMessage_SetNotificationID('789'));
      const firstLastEvaluatedKey = marshall({ NotificationID: '123' });
      const secondLastEvaluatedKey = marshall({ NotificationID: '456' });
      awsClientMocks.dynamoDBClientMock.query = vi
        .fn()
        .mockResolvedValueOnce({
          Items: [marshall(messageRecord, { removeUndefinedValues: true })],
          LastEvaluatedKey: firstLastEvaluatedKey,
        })
        .mockResolvedValueOnce({
          Items: [marshall(secondRecord, { removeUndefinedValues: true })],
          LastEvaluatedKey: secondLastEvaluatedKey,
        })
        .mockResolvedValueOnce({ Items: [marshall(thirdRecord, { removeUndefinedValues: true })] });

      // Act
      const result = await notificationsInstance.getRecordsQuery(filter, 'NotificationIDIndex');

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.query).toHaveBeenCalledTimes(3);
      expect(awsClientMocks.dynamoDBClientMock.query).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ ExclusiveStartKey: firstLastEvaluatedKey })
      );
      expect(awsClientMocks.dynamoDBClientMock.query).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ ExclusiveStartKey: secondLastEvaluatedKey })
      );
      expect(result).toEqual([messageRecord, secondRecord, thirdRecord]);
      expect(observabilityMocks.logger.warn).toHaveBeenCalledExactlyOnceWith(
        'DynamoDB results paginated beyond the first page',
        {
          label: 'getRecordsQuery',
          tableName: 'mockNotificationsDynamoRepositoryName',
          indexName: 'NotificationIDIndex',
          pageCount: 3,
        }
      );
    });
  });

  describe('getRecords', () => {
    const filter = { field: 'NotificationID', value: '123' };

    it('should scan with a filter expression and return the items from a single page', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.scan = vi
        .fn()
        .mockResolvedValueOnce({ Items: [marshall(messageRecord, { removeUndefinedValues: true })] });

      // Act
      const result = await notificationsInstance.getRecords(filter);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.scan).toHaveBeenCalledExactlyOnceWith({
        TableName: 'mockNotificationsDynamoRepositoryName',
        FilterExpression: '#filterField = :filterValue',
        ExpressionAttributeNames: { '#filterField': filter.field },
        ExpressionAttributeValues: marshall({ ':filterValue': filter.value }),
        IndexName: undefined,
        ReturnConsumedCapacity: 'TOTAL',
      });
      expect(result).toEqual([messageRecord]);
      expect(observabilityMocks.logger.warn).not.toHaveBeenCalled();
    });

    it('should return an empty array when no items are found', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.scan = vi.fn().mockResolvedValueOnce({ Items: [] });

      // Act
      const result = await notificationsInstance.getRecords(filter);

      // Assert
      expect(result).toEqual([]);
    });

    it('should request every page and return the items from all pages when results are paginated', async () => {
      // Arrange
      const secondRecord = mockIMessageRecord(mockIProcessedMessage_SetNotificationID('456'));
      const lastEvaluatedKey = marshall({ NotificationID: '123' });
      awsClientMocks.dynamoDBClientMock.scan = vi
        .fn()
        .mockResolvedValueOnce({
          Items: [marshall(messageRecord, { removeUndefinedValues: true })],
          LastEvaluatedKey: lastEvaluatedKey,
        })
        // A page can be empty while further pages still hold matching items when a filter is applied
        .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: marshall({ NotificationID: '200' }) })
        .mockResolvedValueOnce({ Items: [marshall(secondRecord, { removeUndefinedValues: true })] });

      // Act
      const result = await notificationsInstance.getRecords(filter);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.scan).toHaveBeenCalledTimes(3);
      expect(awsClientMocks.dynamoDBClientMock.scan).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ ExclusiveStartKey: lastEvaluatedKey })
      );
      expect(result).toEqual([messageRecord, secondRecord]);
      expect(observabilityMocks.logger.warn).toHaveBeenCalledExactlyOnceWith(
        'DynamoDB results paginated beyond the first page',
        {
          label: 'getRecords',
          tableName: 'mockNotificationsDynamoRepositoryName',
          indexName: undefined,
          pageCount: 3,
        }
      );
    });

    it('should log and rethrow an error if a page request fails', async () => {
      // Arrange
      const error = new Error('Connection failure');
      awsClientMocks.dynamoDBClientMock.scan = vi
        .fn()
        .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: marshall({ NotificationID: '123' }) })
        .mockRejectedValueOnce(error);

      // Act
      const result = notificationsInstance.getRecords(filter);

      // Assert
      await expect(result).rejects.toThrow(error);
      expect(observabilityMocks.logger.error).toHaveBeenCalledExactlyOnceWith('Failure in getting records for table', {
        tableName: 'mockNotificationsDynamoRepositoryName',
        error: error.message,
      });
    });
  });

  it('should log and rethrow an error if the request fails', async () => {
    // Arrange
    const error = new Error('Connection failure');
    awsClientMocks.dynamoDBClientMock.query = vi.fn().mockRejectedValueOnce(error);

    // Act
    const result = notificationsInstance.getRecordsQuery({ field: 'NotificationID', value: '123' });

    // Assert
    await expect(result).rejects.toThrow(error);
    expect(observabilityMocks.logger.error).toHaveBeenCalledExactlyOnceWith(
      'Failure in getting records (query) for table',
      {
        tableName: 'mockNotificationsDynamoRepositoryName',
        error: error.message,
      }
    );
  });
});
