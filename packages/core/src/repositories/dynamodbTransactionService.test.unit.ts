import { TransactionCanceledException, Update } from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import { ServiceMisconfigurationError } from '@common/models/Errors/InternalServerError';
import {
  DynamoTransactionService,
  TransactionConditionFailedError,
} from '@common/repositories/dynamodbTransactionService';
import { MetricsLabels } from '@common/services';
import { iocSpies, mockAWSClientsExpectedBehaviour, mockServicesExpectedBehaviour } from '@test/mocks';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });

vi.mock('@common/services', { spy: true });

describe('DynamoTransactionService', async () => {
  let instance: DynamoTransactionService;

  // Initialize mock services, clients, and repositories
  const { observabilityMocks, awsClientMocks, serviceMocks } = await iocSpies();

  // Test Fixtures
  const update = (tableName: string): Update => ({
    TableName: tableName,
    Key: marshall({ ID: tableName }),
    UpdateExpression: 'SET #attr = :value',
  });
  const updates = [update('TableA'), update('TableB')];

  const transactionCancelled = (CancellationReasons: TransactionCanceledException['CancellationReasons']) =>
    new TransactionCanceledException({ $metadata: {}, message: 'Transaction cancelled', CancellationReasons });

  beforeEach(() => {
    vi.resetAllMocks();

    // Mock SSM store and services responses
    mockServicesExpectedBehaviour(serviceMocks);
    mockAWSClientsExpectedBehaviour(awsClientMocks);
    awsClientMocks.dynamoDBClientMock.transactWriteItems = vi.fn().mockResolvedValue({});

    instance = new DynamoTransactionService(observabilityMocks, awsClientMocks.dynamoDBClientMock);
  });

  it('should send every update in a single transaction, in order', async () => {
    // Act
    await instance.transact(updates);

    // Assert
    expect(awsClientMocks.dynamoDBClientMock.transactWriteItems).toHaveBeenCalledTimes(1);
    expect(awsClientMocks.dynamoDBClientMock.transactWriteItems).toHaveBeenCalledWith({
      TransactItems: [{ Update: updates[0] }, { Update: updates[1] }],
      ReturnConsumedCapacity: 'TOTAL',
    });
  });

  it('should record the consumed capacity of the transaction', async () => {
    // Arrange
    awsClientMocks.dynamoDBClientMock.transactWriteItems = vi.fn().mockResolvedValue({
      ConsumedCapacity: [
        { TableName: 'TableA', WriteCapacityUnits: 2 },
        { TableName: 'TableB', WriteCapacityUnits: 2 },
      ],
    });

    // Act
    await instance.transact(updates);

    // Assert
    expect(observabilityMocks.metrics.addMetric).toHaveBeenCalledWith(
      MetricsLabels.DYNAMODB_CONSUMED_WRITE_CAPACITY_UNITS,
      'Count',
      2
    );
    expect(observabilityMocks.metrics.addMetric).toHaveBeenCalledTimes(4);
  });

  it.each([
    ['no updates', []],
    ['a single update', [update('TableA')]],
    ['more than 100 updates', Array.from({ length: 101 }, (_, index) => update(`Table${index}`))],
  ])('should throw ServiceMisconfigurationError without calling DynamoDB for %s', async (_, invalidUpdates) => {
    // Act
    const result = instance.transact(invalidUpdates);

    // Assert
    await expect(result).rejects.toThrow(ServiceMisconfigurationError);
    expect(awsClientMocks.dynamoDBClientMock.transactWriteItems).not.toHaveBeenCalled();
  });

  it('should throw TransactionConditionFailedError with the index and item of the failed update', async () => {
    // Arrange
    const item = marshall({ ID: 'TableB' });
    awsClientMocks.dynamoDBClientMock.transactWriteItems = vi
      .fn()
      .mockRejectedValueOnce(transactionCancelled([{ Code: 'None' }, { Code: 'ConditionalCheckFailed', Item: item }]));

    // Act
    const result = instance.transact(updates);

    // Assert
    await expect(result).rejects.toThrow(TransactionConditionFailedError);
    await expect(result).rejects.toMatchObject({ index: 1, item });
    expect(observabilityMocks.logger.error).not.toHaveBeenCalled();
  });

  it.each([
    ['a cancellation for another reason', transactionCancelled([{ Code: 'TransactionConflict' }, { Code: 'None' }])],
    ['a cancellation with no reasons', transactionCancelled(undefined)],
    ['any other error', new Error('ProvisionedThroughputExceeded')],
  ])('should log and rethrow %s', async (_, error) => {
    // Arrange
    awsClientMocks.dynamoDBClientMock.transactWriteItems = vi.fn().mockRejectedValueOnce(error);

    // Act
    const result = instance.transact(updates);

    // Assert
    await expect(result).rejects.toThrow(error);
    expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
      'Failure in applying transaction',
      expect.objectContaining({ tableNames: ['TableA', 'TableB'] })
    );
  });
});
