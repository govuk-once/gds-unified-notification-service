import {
  AttributeValue,
  DynamoDB,
  ReturnConsumedCapacity,
  TransactionCanceledException,
  Update,
} from '@aws-sdk/client-dynamodb';
import { InternalServerError, ServiceMisconfigurationError } from '@common/models/Errors/InternalServerError';
import { observeConsumedCapacity } from '@common/repositories/observeConsumedCapacity';
import { ObservabilityService } from '@common/services';

// A transaction of a single update is rejected, as a plain UpdateItem is already atomic at half the write cost.
// DynamoDB accepts at most 100 items per transaction
const MIN_TRANSACTION_UPDATES = 2;
const MAX_TRANSACTION_UPDATES = 100;

/** Thrown when a transaction is cancelled because the condition expression of one of its updates failed. */
export class TransactionConditionFailedError extends InternalServerError {
  constructor(
    // Position of the failed update in the array passed to transact
    public readonly index: number,
    // The item as it was before the transaction, when the update set ReturnValuesOnConditionCheckFailure to ALL_OLD
    public readonly item?: Record<string, AttributeValue>
  ) {
    super([`Condition check failed for update ${index} of the transaction`]);
  }
}

/**
 * Applies updates across one or more tables in a single DynamoDB transaction, so either all of them are persisted or
 * none are. Each update is built by the repository that owns its table.
 */
export class DynamoTransactionService {
  constructor(
    protected readonly observability: ObservabilityService,
    protected readonly client: DynamoDB
  ) {
    this.observability.tracer.captureAWSv3Client(this.client);
  }

  public async transact(updates: Update[]): Promise<void> {
    const tableNames = updates.map(({ TableName }) => TableName);

    if (updates.length < MIN_TRANSACTION_UPDATES || updates.length > MAX_TRANSACTION_UPDATES) {
      const errMsg = `A transaction requires between ${MIN_TRANSACTION_UPDATES} and ${MAX_TRANSACTION_UPDATES} updates, received ${updates.length}`;
      this.observability.logger.error(errMsg, { tableNames });
      throw new ServiceMisconfigurationError([errMsg]);
    }

    try {
      await observeConsumedCapacity(
        this.observability,
        this.transact.name,
        this.client.transactWriteItems({
          TransactItems: updates.map((update) => ({ Update: update })),
          ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
        })
      );
      this.observability.logger.info('Successfully applied transaction', { tableNames });
    } catch (error) {
      const reasons = error instanceof TransactionCanceledException ? (error.CancellationReasons ?? []) : [];
      const index = reasons.findIndex(({ Code }) => Code === 'ConditionalCheckFailed');
      if (index !== -1) {
        this.observability.logger.info('Transaction cancelled by a failed condition check', { tableNames, index });
        throw new TransactionConditionFailedError(index, reasons[index].Item);
      }

      this.observability.logger.error('Failure in applying transaction', {
        tableNames,
        error: this.observability.formatError(error),
      });
      throw error;
    }
  }
}
