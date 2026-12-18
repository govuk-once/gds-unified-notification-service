import { InternalServerError } from '@common/models/Errors/InternalServerError';
import {
  AttributeValue,
  ConditionalCheckFailedException,
  TransactionConflictException,
} from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import { NotFoundError, NotificationStateEnum, ParsingFailedError } from '@common/models';
import { IDynamoAttributesSchema, IMessageRecord } from '@common/repositories/interfaces';
import {
  APPLIED_EVENT_IDS_ATTRIBUTE,
  NotificationsDynamoRepository,
} from '@common/repositories/notificationsDynamoRepository';
import DateInSeconds from '@common/utils/dateInSeconds';
import SSMParameters from '@shared/ssmParameter';
import {
  iocSpies,
  mockAWSClientsExpectedBehaviour,
  mockIAnalytics,
  mockIMessageRecord,
  mockIProcessedMessage,
  mockIProcessedMessageRecord,
  mockServicesExpectedBehaviour,
} from '@test/mocks';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });
vi.mock('@aws-sdk/util-dynamodb', { spy: true });

vi.mock('@common/services', { spy: true });

describe('NotificationsDynamoRepository', async () => {
  let instance: NotificationsDynamoRepository;

  // Initialize mock services, clients, and repositories
  const { observabilityMocks, awsClientMocks, serviceMocks } = await iocSpies();

  // Test Fixtures
  const message = mockIProcessedMessage();
  const messageRecord = mockIMessageRecord(message);
  const messageRecordWithExpiration = mockIMessageRecord(message, { ExpirationDateTime: true });
  const processedMessageRecord = mockIProcessedMessageRecord(message);

  beforeEach(async () => {
    // Reset all mock
    vi.resetAllMocks();
    vi.useRealTimers();

    // Mock SSM store and services responses
    mockServicesExpectedBehaviour(serviceMocks);
    mockAWSClientsExpectedBehaviour(awsClientMocks);

    instance = await NotificationsDynamoRepository.create(
      serviceMocks.configurationServiceMock,
      observabilityMocks,
      awsClientMocks.dynamoDBClientMock
    );
  });

  describe('create', () => {
    it('should call create with correct params', async () => {
      // Act
      const result = await NotificationsDynamoRepository.create(
        serviceMocks.configurationServiceMock,
        observabilityMocks,
        awsClientMocks.dynamoDBClientMock
      );

      // Assert
      expect(serviceMocks.configurationServiceMock.getParameter).toHaveBeenCalledWith(
        SSMParameters.Table.Message.Attributes,
        IDynamoAttributesSchema
      );
      expect(result).toBeInstanceOf(NotificationsDynamoRepository);
    });
  });

  describe('CreateRecord', () => {
    const recordBody = {
      NotificationID: '2536bd9b-611b-453c-ba3d-e34783e4c9d1',
      DepartmentID: 'TEST01',
      UserID: 'UserID',
      NotificationTitle: 'Hi there',
      NotificationBody: 'You have a new message in the message center',
      ReceivedDateTime: '202601021513',
      Events: [],
      OrganisationID: 'ORG01',
    };

    it('marshall record should be sent', async () => {
      // Arrange
      vi.useFakeTimers();
      const date = new Date();
      vi.setSystemTime(date);
      const expirationDate = DateInSeconds.toUnix(date) + 30 * 60 * 60 * 24;

      // Act
      await instance.createRecord(messageRecord);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.putItem).toHaveBeenCalledWith(
        expect.objectContaining({
          TableName: 'mockNotificationsDynamoRepositoryName',
          Item: marshall({ ...messageRecord, ExpirationDateTime: expirationDate }, { removeUndefinedValues: true }),
        })
      );
    });

    it('should throw an error if record does not match the message record schema', async () => {
      // Arrange
      const invalidRecord = {
        NotificationID: '2536bd9b-611b-453c-ba3d-e34783e4c9d1',
        DepartmentID: 'TEST01',
        UserID: 'UserID',
        NotificationTitle: 'Hi there',
        NotificationBody: 'You have a new message in the message center',
        Events: [],
      } as unknown as IMessageRecord;

      // Act
      const result = instance.createRecord(invalidRecord);

      // Assert
      await expect(result).rejects.toThrow(
        new ParsingFailedError(['Input to create record does not match the record schema'])
      );
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
        'Input to create record does not match the record schema',
        { record: invalidRecord }
      );
    });

    it('should log an error if the request fails.', async () => {
      // Arrange
      const record: IMessageRecord = recordBody;
      const error = new Error('Connection Failure');
      awsClientMocks.dynamoDBClientMock.putItem = vi.fn().mockRejectedValueOnce(error);

      // Act
      const result = instance.createRecord(record);

      // Assert
      await expect(result).rejects.toThrow(error);
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith('Failure in creating record table', {
        error: error.message,
        tableName: 'mockNotificationsDynamoRepositoryName',
      });
    });

    it('should calculate TTL for a notification using RequestedDaysToExpire if a record request contains it', async () => {
      // Arrange
      vi.useFakeTimers();
      const date = new Date();
      vi.setSystemTime(date);
      awsClientMocks.dynamoDBClientMock.putItem = vi.fn().mockResolvedValueOnce({
        ConsumedCapacity: {
          ReadCapacityUnits: 1,
          WriteCapacityUnits: 1,
        },
      });

      const record: IMessageRecord = { ...recordBody, RequestedDaysToExpire: 25 };
      const expirationDateTime = DateInSeconds.toUnix(date) + 25 * 24 * 60 * 60;

      // Act
      await instance.createRecord(record);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.putItem).toHaveBeenCalledWith(
        expect.objectContaining({
          TableName: 'mockNotificationsDynamoRepositoryName',
          Item: marshall({ ...record, ExpirationDateTime: expirationDateTime }),
        })
      );
    });
  });

  describe('CreateRecordBatch', () => {
    it('should create a PutRequest request out of marshalled record and should be sent with batchWriteItem', async () => {
      // Arrange
      const record: IMessageRecord[] = [messageRecord];
      awsClientMocks.dynamoDBClientMock.batchWriteItem = vi.fn().mockResolvedValueOnce({
        ConsumedCapacity: [
          {
            ReadCapacityUnits: 1,
            WriteCapacityUnits: 1,
          },
        ],
      });

      // Act
      await instance.createRecordBatch(record);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.batchWriteItem).toHaveBeenCalledWith(
        expect.objectContaining({
          RequestItems: {
            mockNotificationsDynamoRepositoryName: [
              {
                PutRequest: {
                  Item: {
                    ...marshall(record[0], { removeUndefinedValues: true }),
                    ExpirationDateTime: { N: expect.any(String) },
                  },
                },
              },
            ],
          },
        })
      );
    });

    it('should log an error if an empty list is given', async () => {
      // Arrange
      const record: IMessageRecord[] = [];

      // Act
      await instance.createRecordBatch(record);

      // Assert
      expect(observabilityMocks.logger.warn).toHaveBeenCalledWith(`Triggered createRecordBatch with an empty array`);
    });

    it('should throw an error if an item in the input array does not match the record schema', async () => {
      // Arrange
      const records = [
        messageRecord,
        {
          ...messageRecord,
          OrganisationID: undefined,
        },
      ] as unknown as IMessageRecord[];

      // Act
      const result = instance.createRecordBatch(records);

      // Assert
      await expect(result).rejects.toThrow(
        new ParsingFailedError(['An item in array to create a batch of records does not match the record schema'])
      );
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
        'An item in array to create a batch of records does not match the record schema',
        { record: records[1] }
      );
    });

    it('should split records into batch writes of at most 25 items', async () => {
      // Arrange
      const records: IMessageRecord[] = Array.from({ length: 60 }, () => messageRecord);
      awsClientMocks.dynamoDBClientMock.batchWriteItem = vi.fn().mockResolvedValue({});

      // Act
      await instance.createRecordBatch(records);

      // Assert
      const writeSizes = vi
        .mocked(awsClientMocks.dynamoDBClientMock.batchWriteItem)
        .mock.calls.map(([input]) => input.RequestItems?.['mockNotificationsDynamoRepositoryName'].length);
      expect(writeSizes).toEqual([25, 25, 10]);
    });

    it('should not write anything when any record in the list fails validation', async () => {
      // Arrange
      const records = [...Array.from({ length: 30 }, () => messageRecord), { ...messageRecord, NotificationID: 1 }];
      awsClientMocks.dynamoDBClientMock.batchWriteItem = vi.fn().mockResolvedValue({});

      // Act
      const result = instance.createRecordBatch(records as unknown as IMessageRecord[]);

      // Assert
      await expect(result).rejects.toThrow(ParsingFailedError);
      expect(awsClientMocks.dynamoDBClientMock.batchWriteItem).not.toHaveBeenCalled();
    });

    describe('when DynamoDB leaves items unprocessed', () => {
      const tableName = 'mockNotificationsDynamoRepositoryName';

      beforeEach(() => {
        vi.useFakeTimers();
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      it('should resend only the unprocessed items and resolve once they are written', async () => {
        // Arrange
        const records: IMessageRecord[] = [messageRecord, messageRecord];
        const unprocessed = [{ PutRequest: { Item: { NotificationID: { S: 'unprocessed' } } } }];
        awsClientMocks.dynamoDBClientMock.batchWriteItem = vi
          .fn()
          .mockResolvedValueOnce({ UnprocessedItems: { [tableName]: unprocessed } })
          .mockResolvedValueOnce({});

        // Act
        const result = instance.createRecordBatch(records);
        await vi.runAllTimersAsync();
        await result;

        // Assert
        expect(awsClientMocks.dynamoDBClientMock.batchWriteItem).toHaveBeenCalledTimes(2);
        expect(awsClientMocks.dynamoDBClientMock.batchWriteItem).toHaveBeenLastCalledWith(
          expect.objectContaining({ RequestItems: { [tableName]: unprocessed } })
        );
      });

      it('should throw when items are still unprocessed after all attempts', async () => {
        // Arrange
        const unprocessed = [{ PutRequest: { Item: { NotificationID: { S: 'unprocessed' } } } }];
        awsClientMocks.dynamoDBClientMock.batchWriteItem = vi
          .fn()
          .mockResolvedValue({ UnprocessedItems: { [tableName]: unprocessed } });

        // Act
        const outcome = instance.createRecordBatch([messageRecord]).catch((error: unknown) => error);
        await vi.runAllTimersAsync();

        // Assert
        expect(await outcome).toBeInstanceOf(InternalServerError);
        expect(awsClientMocks.dynamoDBClientMock.batchWriteItem).toHaveBeenCalledTimes(3);
        expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
          'Failed to write records to table, items still unprocessed after all attempts',
          { tableName, unprocessedCount: 1, attempts: 3 }
        );
      });
    });

    it('should not start further batch writes once a write has failed', async () => {
      // Arrange
      const records: IMessageRecord[] = Array.from({ length: 300 }, () => messageRecord);
      awsClientMocks.dynamoDBClientMock.batchWriteItem = vi.fn().mockRejectedValue(new Error('Connection Failure'));

      // Act
      const result = instance.createRecordBatch(records);

      // Assert: 12 batch writes are needed, but only the 5 allowed in flight were started
      await expect(result).rejects.toThrow('Connection Failure');
      expect(awsClientMocks.dynamoDBClientMock.batchWriteItem).toHaveBeenCalledTimes(5);
    });

    it('should log the table name and rethrow when the request fails', async () => {
      // Arrange
      const record: IMessageRecord[] = [messageRecord];
      const error = new Error('Connection Failure');
      awsClientMocks.dynamoDBClientMock.batchWriteItem = vi.fn().mockRejectedValueOnce(error);

      // Act
      const result = instance.createRecordBatch(record);

      // Assert
      await expect(result).rejects.toThrow(error);
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith('Failed to write records to table', {
        tableName: 'mockNotificationsDynamoRepositoryName',
        attempt: 1,
        error: error.message,
      });
    });
  });

  describe('UpdateItem', () => {
    it('should successful send an update item request to dynamo client.', async () => {
      // Arrange
      const mockUpdatedRecord: Partial<IMessageRecord> = {
        NotificationID: '2536bd9b-611b-453c-ba3d-e34783e4c9d1',
        ProcessedDateTime: '202601021513',
        ExternalUserID: 'External-1234',
      };
      awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockResolvedValueOnce({
        ConsumedCapacity: {
          ReadCapacityUnits: 1,
          WriteCapacityUnits: 1,
        },
      });

      // Act
      await instance.updateRecord(mockUpdatedRecord);

      // Assert
      expect(awsClientMocks.dynamoDBClientMock.updateItem).toHaveBeenCalledWith({
        TableName: 'mockNotificationsDynamoRepositoryName',
        Key: marshall({
          ['NotificationID']: mockUpdatedRecord.NotificationID,
        }),
        ExpressionAttributeNames: {
          '#ExternalUserID': 'ExternalUserID',
          '#ProcessedDateTime': 'ProcessedDateTime',
        },
        ExpressionAttributeValues: {
          ':ExternalUserID': {
            S: 'External-1234',
          },
          ':ProcessedDateTime': {
            S: '202601021513',
          },
        },
        UpdateExpression: `set #ProcessedDateTime = :ProcessedDateTime, #ExternalUserID = :ExternalUserID`,
        ReturnConsumedCapacity: 'TOTAL',
      });
    });

    it('should log an error if the request fails', async () => {
      // Arrange
      const error = new Error('Connection Failure');
      awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockRejectedValueOnce(error);

      // Act
      const result = instance.updateRecord(messageRecord);

      // Assert
      await expect(result).rejects.toThrow(error);
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
        'Failure in updating record table',
        expect.objectContaining({
          tableName: 'mockNotificationsDynamoRepositoryName',
          error: error.message,
        })
      );
    });

    describe('when the update conflicts with a transaction on the item', () => {
      const conflict = () => new TransactionConflictException({ message: 'Transaction is ongoing', $metadata: {} });

      beforeEach(() => {
        vi.useFakeTimers();
      });
      afterEach(() => {
        vi.useRealTimers();
      });

      it('should resend the update and resolve once it succeeds', async () => {
        // Arrange
        awsClientMocks.dynamoDBClientMock.updateItem = vi
          .fn()
          .mockRejectedValueOnce(conflict())
          .mockResolvedValueOnce({});

        // Act
        const result = instance.updateRecord(messageRecord);
        await vi.runAllTimersAsync();
        await result;

        // Assert
        expect(awsClientMocks.dynamoDBClientMock.updateItem).toHaveBeenCalledTimes(2);
        expect(observabilityMocks.logger.warn).toHaveBeenCalledWith(
          'Retrying update that conflicted with a transaction on the item',
          { tableName: 'mockNotificationsDynamoRepositoryName', attempt: 1 }
        );
        expect(observabilityMocks.logger.error).not.toHaveBeenCalled();
      });

      it('should log and throw when the update still conflicts after all attempts', async () => {
        // Arrange
        const error = conflict();
        awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockRejectedValue(error);

        // Act
        const outcome = instance.updateRecord(messageRecord).catch((caught: unknown) => caught);
        await vi.runAllTimersAsync();

        // Assert
        expect(await outcome).toBe(error);
        expect(awsClientMocks.dynamoDBClientMock.updateItem).toHaveBeenCalledTimes(3);
        expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
          'Failure in updating record table',
          expect.objectContaining({ tableName: 'mockNotificationsDynamoRepositoryName' })
        );
      });
    });

    it('should not resend the update when it fails for any other reason', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockRejectedValue(new Error('Connection Failure'));

      // Act
      const result = instance.updateRecord(messageRecord);

      // Assert
      await expect(result).rejects.toThrow('Connection Failure');
      expect(awsClientMocks.dynamoDBClientMock.updateItem).toHaveBeenCalledTimes(1);
    });

    it('should throw an error fields for the items does not match the record schema', async () => {
      // Arrange
      const record = {
        NotificationID: 12345678,
      } as unknown as IMessageRecord;

      // Act
      const result = instance.updateRecord(record);

      // Assert
      await expect(result).rejects.toThrow(
        new ParsingFailedError(['Fields used to update record in table do not match the record schema'])
      );
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
        'Fields used to update record in table do not match the record schema',
        { recordFields: record }
      );
    });
  });

  describe('GetRecord', () => {
    it('should return unmarshall data', async () => {
      // Arrange
      const notificationID = 'efe72235-d02a-45a9-b9d4-a04ff992fcc3';

      awsClientMocks.dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({
        Item: marshall(messageRecord, { removeUndefinedValues: true }),
      });

      // Act
      const result = await instance.getRecord(notificationID);

      // Assert
      expect(result).toEqual(messageRecord);
    });

    it('if item is not found null should be returned', async () => {
      // Arrange
      const mockNotificationID = '1234';
      awsClientMocks.dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({});

      // Act
      const result = await instance.getRecord(mockNotificationID);

      // Assert
      expect(result).toBeNull();
    });

    it('should log an error if the request fails', async () => {
      // Arrange
      const mockNotificationID = '1234';
      const error = new Error('Connection Failure');
      awsClientMocks.dynamoDBClientMock.getItem = vi.fn().mockRejectedValueOnce(error);

      // Act
      const result = instance.getRecord(mockNotificationID);

      // Assert
      await expect(result).rejects.toThrow(error);
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith('Failure in getting record for table', {
        tableName: 'mockNotificationsDynamoRepositoryName',
        error: error.message,
      });
    });

    it('should throw an error if the record retrieved from the table does not match the record schema', async () => {
      // Arrange
      const mockInvalidRecord = {
        NotificationID: 12345678,
      } as unknown as IMessageRecord;
      awsClientMocks.dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({
        Item: marshall(mockInvalidRecord),
      });
      const keyValue = '111111111';

      // Act
      const result = instance.getRecord(keyValue);

      // Assert
      await expect(result).rejects.toThrow(
        new ParsingFailedError([
          'Record in table failed to parse to record schema',
          'Invalid input: expected string, received number → at NotificationID.',
          'Invalid input: expected string, received undefined → at OrganisationID.',
          'Invalid input: expected string, received undefined → at NotificationTitle.',
          'Invalid input: expected string, received undefined → at NotificationBody.',
          'Invalid input: expected array, received undefined → at Events.',
        ])
      );
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith('Record in table failed to parse to record schema', {
        tableName: 'mockNotificationsDynamoRepositoryName',
        key: 'NotificationID',
        value: keyValue,
      });
    });

    it('should use fallback if ExpirationDatetime is in datetime string format', async () => {
      // Arrange
      const notificationID = 'efe72235-d02a-45a9-b9d4-a04ff992fcc3';
      const ExpirationDateTime = messageRecordWithExpiration.ExpirationDateTime! * 1000;
      const dynamoItemWithDatetime = {
        ...messageRecordWithExpiration,
        ExpirationDateTime: new Date(ExpirationDateTime * 1000).toISOString(),
      };
      const messageRecordWithNoExpiration = {
        ...messageRecordWithExpiration,
        ExpirationDateTime: ExpirationDateTime,
      };

      awsClientMocks.dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({
        Item: marshall(dynamoItemWithDatetime, { removeUndefinedValues: true }),
      });

      // Act
      const result = await instance.getRecord(notificationID);

      // Assert
      expect(result).toEqual(messageRecordWithNoExpiration);
    });

    it('should set ExpirationDatetime as undefined if not in datetime string format', async () => {
      // Arrange
      const notificationID = 'efe72235-d02a-45a9-b9d4-a04ff992fcc3';
      const dynamoItemWithDatetime = {
        ...messageRecordWithExpiration,
        ExpirationDateTime: 'a date',
      };

      awsClientMocks.dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({
        Item: marshall(dynamoItemWithDatetime, { removeUndefinedValues: true }),
      });

      // Act
      const result = await instance.getRecord(notificationID);

      // Assert
      expect(result).toEqual({ ...messageRecordWithExpiration, ExpirationDateTime: undefined });
    });
  });

  describe('applyEvent', () => {
    const event = mockIAnalytics('eb456589-f3e2-4384-9344-853ad05147e5', NotificationStateEnum.RECEIVED);
    const appliedItem: Record<string, AttributeValue> = marshall({
      NotificationID: event.NotificationID,
      Events: [event],
      [APPLIED_EVENT_IDS_ATTRIBUTE]: new Set([event.EventID]),
    });

    const conditionalCheckFailed = (item?: Record<string, AttributeValue>) =>
      new ConditionalCheckFailedException({ $metadata: {}, message: 'The conditional request failed', Item: item });

    beforeEach(() => {
      awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockResolvedValue({});
    });

    describe('buildApplyEventUpdate', () => {
      it('should build an update that appends the event guarded by EventID and the notification existing', () => {
        // Act
        const result = instance.buildApplyEventUpdate(event);

        // Assert
        expect(result).toEqual({
          TableName: 'mockNotificationsDynamoRepositoryName',
          Key: marshall({ NotificationID: event.NotificationID }),
          ConditionExpression: 'attribute_exists(#key) AND NOT contains(#applied, :eventID)',
          UpdateExpression: 'SET #events = list_append(#events, :events) ADD #applied :eventIDs',
          ExpressionAttributeNames: {
            '#key': 'NotificationID',
            '#events': 'Events',
            '#applied': APPLIED_EVENT_IDS_ATTRIBUTE,
          },
          ExpressionAttributeValues: marshall({
            ':events': [event],
            ':eventID': event.EventID,
            ':eventIDs': new Set([event.EventID]),
          }),
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        });
      });
    });

    it('should send the event update as a single UpdateItem', async () => {
      // Act
      const result = await instance.applyEvent(event);

      // Assert
      expect(result).toBe(true);
      expect(awsClientMocks.dynamoDBClientMock.updateItem).toHaveBeenCalledTimes(1);
      expect(awsClientMocks.dynamoDBClientMock.updateItem).toHaveBeenCalledWith({
        ...instance.buildApplyEventUpdate(event),
        ReturnConsumedCapacity: 'TOTAL',
      });
    });

    it('should return false without throwing when the EventID has already been applied', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockRejectedValueOnce(conditionalCheckFailed(appliedItem));

      // Act
      const result = await instance.applyEvent(event);

      // Assert
      expect(result).toBe(false);
      expect(observabilityMocks.logger.error).not.toHaveBeenCalled();
    });

    it('should throw NotFoundError when the notification does not exist', async () => {
      // Arrange
      awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockRejectedValueOnce(conditionalCheckFailed());

      // Act
      const result = instance.applyEvent(event);

      // Assert
      await expect(result).rejects.toThrow(NotFoundError);
    });

    it('should log and rethrow any other failure', async () => {
      // Arrange
      const error = new Error('ProvisionedThroughputExceeded');
      awsClientMocks.dynamoDBClientMock.updateItem = vi.fn().mockRejectedValueOnce(error);

      // Act
      const result = instance.applyEvent(event);

      // Assert
      await expect(result).rejects.toThrow(error);
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
        'Failure in applying event to record in table',
        expect.objectContaining({ NotificationID: event.NotificationID, EventID: event.EventID })
      );
    });

    describe('resolveApplyEventConditionFailure', () => {
      it('should return false when the existing item already holds the EventID', () => {
        // Act, Assert
        expect(instance.resolveApplyEventConditionFailure(appliedItem, event)).toBe(false);
      });

      it('should throw NotFoundError when there is no existing item', () => {
        // Act, Assert
        expect(() => instance.resolveApplyEventConditionFailure(undefined, event)).toThrow(NotFoundError);
      });

      it('should throw NotFoundError when the existing item does not hold the EventID', () => {
        // Arrange
        const item: Record<string, AttributeValue> = marshall({ NotificationID: event.NotificationID, Events: [] });

        // Act, Assert
        expect(() => instance.resolveApplyEventConditionFailure(item, event)).toThrow(NotFoundError);
      });
    });
  });

  describe('getProcessedMessageByID', () => {
    it('should use fallback if ExpirationDatetime is in datetime string format', async () => {
      // Arrange
      const notificationID = 'efe72235-d02a-45a9-b9d4-a04ff992fcc3';
      const dynamoItemWithDatetime = {
        ...processedMessageRecord,
        ExpirationDateTime: new Date(processedMessageRecord.ExpirationDateTime * 1000).toISOString(),
      };

      awsClientMocks.dynamoDBClientMock.getItem = vi.fn().mockResolvedValueOnce({
        Item: marshall(dynamoItemWithDatetime, { removeUndefinedValues: true }),
      });

      // Act
      const result = await instance.getProcessedMessageByID(notificationID);

      // Assert
      expect(result).toEqual(processedMessageRecord);
    });

    it('should return undefined if ExpirationDatetime fails to be parsed', async () => {
      // Arrange
      const notificationID = 'efe72235-d02a-45a9-b9d4-a04ff992fcc3';
      const messageRecord: IMessageRecord = {
        ...messageRecordWithExpiration,
        ExpirationDateTime: undefined,
      };
      instance.getRecord = vi.fn().mockResolvedValueOnce(messageRecord);

      // Act
      const result = await instance.getProcessedMessageByID(notificationID);

      // Assert
      expect(result).toEqual(undefined);
    });
  });

  describe('getProcessedMessages', () => {
    it('should return undefined if ExpirationDatetime fails to be parsed', async () => {
      // Arrange
      const externalUserID = 'user_1';
      const messageRecord: IMessageRecord = {
        ...messageRecordWithExpiration,
        ExpirationDateTime: undefined,
      };
      instance.getRecordsQuery = vi.fn().mockResolvedValueOnce([messageRecord]);

      // Act
      const result = await instance.getProcessedMessages(externalUserID);

      // Assert
      expect(result).toEqual([]);
    });
  });
});
