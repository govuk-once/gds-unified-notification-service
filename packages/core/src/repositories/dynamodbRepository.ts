import { MetricUnit } from '@aws-lambda-powertools/metrics';
import {
  AttributeValue,
  BatchWriteItemCommandInput,
  BatchWriteItemCommandOutput,
  ConsumedCapacity,
  DeleteItemCommandInput,
  DynamoDB,
  QueryCommandInput,
  ReturnConsumedCapacity,
  ScanCommandInput,
  UpdateItemCommandInput,
} from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import {
  InternalServerError,
  ParsingFailedError,
  ServiceMisconfigurationError,
} from '@common/models/Errors/InternalServerError';
import { IDynamoAttributes } from '@common/repositories/interfaces/IDynamoKeys';
import { ConfigurationService, MetricsLabels, ObservabilityService } from '@common/services';
import { zodErrorFormatter } from '@common/utils';
import { chunkArray } from '@common/utils/chunkArray';
import { mapWithConcurrency } from '@common/utils/mapWithConcurrency';
import DateInSeconds from '@common/utils/dateInSeconds';
import z, { ZodObject } from 'zod';

// DynamoDB BatchWriteItem accepts at most 25 items per request
const MAX_BATCH_WRITE_ITEMS = 25;
// Items DynamoDB reports as unprocessed (e.g. throttling) are resent with exponential backoff and full jitter before
// giving up, so concurrent writes throttled together do not retry in lockstep
const MAX_BATCH_WRITE_ATTEMPTS = 3;
const BATCH_WRITE_RETRY_BASE_DELAY_MS = 100;
// Batch writes are independent, so a few are kept in flight at once. No new write is started after one fails
const MAX_CONCURRENT_BATCH_WRITES = 5;

export abstract class DynamodbRepository<RecordSchema extends ZodObject> {
  protected abstract recordSchema: RecordSchema;

  constructor(
    protected readonly config: ConfigurationService,
    protected readonly observability: ObservabilityService,
    protected readonly client: DynamoDB,
    protected readonly tableAttributes: IDynamoAttributes
  ) {
    this.observability.tracer.captureAWSv3Client(this.client);
  }

  public async observeCapacity<
    ObservableDynamoDBPromise extends { ConsumedCapacity?: ConsumedCapacity | ConsumedCapacity[] },
  >(label: string, promise: Promise<ObservableDynamoDBPromise>): Promise<ObservableDynamoDBPromise> {
    const result = await promise;
    if (result.ConsumedCapacity) {
      for (const consumedCapacity of Array.isArray(result.ConsumedCapacity)
        ? result.ConsumedCapacity
        : [result.ConsumedCapacity]) {
        const cu = consumedCapacity.CapacityUnits ?? 0;
        const rcu = consumedCapacity.ReadCapacityUnits ?? 0;
        const wcu = consumedCapacity.WriteCapacityUnits ?? 0;
        const gsi = consumedCapacity.GlobalSecondaryIndexes ?? {};
        const lsi = consumedCapacity.LocalSecondaryIndexes ?? {};
        const table = consumedCapacity.TableName ?? {};

        this.observability.metrics.addMetric(
          MetricsLabels.DYNAMODB_CONSUMED_READ_CAPACITY_UNITS,
          MetricUnit.Count,
          rcu
        );
        this.observability.metrics.addMetric(
          MetricsLabels.DYNAMODB_CONSUMED_WRITE_CAPACITY_UNITS,
          MetricUnit.Count,
          wcu
        );
        this.observability.logger.info('Dynamodb Usage', { label, table, cu, rcu, wcu, gsi, lsi });
      }
    }
    return result;
  }

  public async createRecord(record: z.infer<RecordSchema>): Promise<void> {
    this.observability.logger.info('Creating record in table', { tableName: this.tableAttributes.name });

    const { data, error } = this.recordSchema.safeParse(record);
    if (error) {
      this.observability.logger.error('Input to create record does not match the record schema', { record });
      throw new ParsingFailedError(['Input to create record does not match the record schema']);
    }

    try {
      await this.observeCapacity(
        this.createRecord.name,
        this.client.putItem({
          TableName: this.tableAttributes.name,
          Item: marshall(this.beforeCreate(data), { removeUndefinedValues: true }),
          ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
        })
      );
      this.observability.logger.info('Successfully created record in table', { tableName: this.tableAttributes.name });
    } catch (error) {
      this.observability.logger.error('Failure in creating record table', {
        tableName: this.tableAttributes.name,
        error: this.observability.formatError(error),
      });
      throw error;
    }
  }

  /**
   * Creates records in the table, splitting them into as many DynamoDB batch writes as needed, a few of which run at
   * once. All records are validated before the first write, but the writes themselves are not atomic: if one fails, no
   * further writes are started but the records from writes already made or in flight remain in the table.
   */
  public async createRecordBatch(batchRecords: z.infer<RecordSchema>[]): Promise<void> {
    this.observability.logger.info('Creating records in table', {
      batchRecordLength: batchRecords.length,
      tableName: this.tableAttributes.name,
    });

    if (batchRecords.length === 0) {
      this.observability.logger.warn('Triggered createRecordBatch with an empty array');
      return;
    }

    const parsedBatchRecords = batchRecords.flatMap((record) => {
      const { data, error } = this.recordSchema.safeParse(record);

      if (error) {
        this.observability.logger.error(
          'An item in array to create a batch of records does not match the record schema',
          { record }
        );
        throw new ParsingFailedError([
          'An item in array to create a batch of records does not match the record schema',
        ]);
      }

      return [data];
    });

    await mapWithConcurrency(
      chunkArray(parsedBatchRecords, MAX_BATCH_WRITE_ITEMS),
      MAX_CONCURRENT_BATCH_WRITES,
      (recordsInWrite) => this.batchWriteWithRetry(recordsInWrite)
    );

    this.observability.logger.info('Successfully created records in table', { tableName: this.tableAttributes.name });
  }

  /** Sends one BatchWriteItem request (at most 25 records), resending any items DynamoDB leaves unprocessed. */
  private async batchWriteWithRetry(records: z.infer<RecordSchema>[]): Promise<void> {
    let requestItems: BatchWriteItemCommandInput['RequestItems'];

    for (let attempt = 1; ; attempt++) {
      let response: BatchWriteItemCommandOutput;
      try {
        // Marshalled on the first attempt only, later attempts resend the items DynamoDB left unprocessed
        requestItems ??= {
          [this.tableAttributes.name]: records.map((record) => ({
            PutRequest: { Item: marshall(this.beforeCreate(record), { removeUndefinedValues: true }) },
          })),
        };
        response = await this.observeCapacity(
          this.createRecordBatch.name,
          this.client.batchWriteItem({
            RequestItems: requestItems,
            ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
          })
        );
      } catch (error) {
        this.observability.logger.error('Failed to write records to table', {
          tableName: this.tableAttributes.name,
          attempt,
          error: this.observability.formatError(error),
        });
        throw error;
      }

      // DynamoDB can accept the call but leave some items unwritten (e.g. throttling), only resend those
      const unprocessedItems = response.UnprocessedItems?.[this.tableAttributes.name] ?? [];
      if (unprocessedItems.length === 0) {
        return;
      }
      if (attempt >= MAX_BATCH_WRITE_ATTEMPTS) {
        this.observability.logger.error(
          'Failed to write records to table, items still unprocessed after all attempts',
          {
            tableName: this.tableAttributes.name,
            unprocessedCount: unprocessedItems.length,
            attempts: attempt,
          }
        );
        throw new InternalServerError([
          `Failed to create ${unprocessedItems.length} record(s) in table ${this.tableAttributes.name} after ${attempt} attempt(s)`,
        ]);
      }

      this.observability.logger.warn('Retrying records that were not processed by batch write', {
        tableName: this.tableAttributes.name,
        unprocessedCount: unprocessedItems.length,
        attempt,
      });
      requestItems = { [this.tableAttributes.name]: unprocessedItems };
      await new Promise((resolve) =>
        setTimeout(resolve, Math.random() * BATCH_WRITE_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1))
      );
    }
  }

  public async updateRecord(
    recordFields: Partial<z.infer<RecordSchema>>,
    options?: { resetExpirationDate: boolean }
  ): Promise<void> {
    this.observability.logger.info('Update record in table', {
      tableName: this.tableAttributes.name,
      key: this.tableAttributes.hashKey,
    });

    const { data, error } = this.recordSchema.partial().safeParse(recordFields);
    if (error) {
      this.observability.logger.error('Fields used to update record in table do not match the record schema', {
        recordFields,
      });
      throw new ParsingFailedError(['Fields used to update record in table do not match the record schema']);
    }

    const keyValue = data[this.tableAttributes.hashKey];
    const attributes = new Set([
      this.tableAttributes.hashKey,
      this.tableAttributes.rangeKey,
      ...this.tableAttributes.attributes,
    ]);

    // Filter out known keys from payloads - as dynamodb updates cannot be updating those fields
    const entries = Object.entries(this.beforeUpdate(recordFields)).filter(
      ([key, value]) => !attributes.has(key) && value != undefined
    );

    const updateExpression = 'set ' + entries.map(([key]) => `#${key} = :${key}`).join(', ');
    const expressionAttributeNames = Object.fromEntries(entries.map(([k]) => [`#${k}`, k]));
    const expressionAttributeValues = marshall(Object.fromEntries(entries.map(([key, value]) => [`:${key}`, value])), {
      removeUndefinedValues: true,
    });

    const params: UpdateItemCommandInput = {
      TableName: this.tableAttributes.name,
      Key: marshall({
        [this.tableAttributes.hashKey]: keyValue,
      }),
      ExpressionAttributeNames: expressionAttributeNames,
      ExpressionAttributeValues: expressionAttributeValues,
      UpdateExpression: updateExpression,
      ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
    };

    try {
      await this.observeCapacity(this.updateRecord.name, this.client.updateItem(params));
      this.observability.logger.info('Successfully updated record in table', {
        tableName: this.tableAttributes.name,
        params,
        entries,
        recordFields,
      });
    } catch (error) {
      this.observability.logger.error('Failure in updating record table', {
        tableName: this.tableAttributes.name,
        error: this.observability.formatError(error),
        params,
        entries,
        recordFields,
      });

      throw error;
    }
  }

  public async appendToList<T>(keyValue: string, listKey: string, item: T) {
    const params: UpdateItemCommandInput = {
      TableName: this.tableAttributes.name,
      Key: marshall({
        [this.tableAttributes.hashKey]: keyValue,
      }),
      UpdateExpression: 'SET #attr = list_append(#attr, :value)',
      ExpressionAttributeNames: { '#attr': listKey },
      ExpressionAttributeValues: marshall({ ':value': item }),
    };

    try {
      await this.observeCapacity(this.appendToList.name, this.client.updateItem(params));
      this.observability.logger.info('Successfully updated record in table', {
        tableName: this.tableAttributes.name,
        params,
        listKey,
        item,
      });
    } catch (error) {
      this.observability.logger.error('Failure in updating record table', {
        tableName: this.tableAttributes.name,
        error: this.observability.formatError(error),
        params,
        listKey,
        item,
      });
      throw error;
    }
  }

  public async getRecord(keyValue: string): Promise<z.infer<RecordSchema> | null> {
    this.observability.logger.info('Retrieving record in table', {
      tableName: this.tableAttributes.name,
      key: this.tableAttributes.hashKey,
      value: keyValue,
    });

    const params = {
      TableName: this.tableAttributes.name,
      Key: marshall({
        [this.tableAttributes.hashKey]: keyValue,
      }),
    };

    try {
      const { Item } = await this.client.getItem(params);

      if (!Item) {
        this.observability.logger.info('No item in table', {
          tableName: this.tableAttributes.name,
          key: this.tableAttributes.hashKey,
          value: keyValue,
        });
        return null;
      }

      const result = unmarshall(Item);
      const { data, error } = this.recordSchema.safeParse(result);

      if (error) {
        this.observability.logger.error('Record in table failed to parse to record schema', {
          tableName: this.tableAttributes.name,
          key: this.tableAttributes.hashKey,
          value: keyValue,
        });
        throw new ParsingFailedError(['Record in table failed to parse to record schema', ...zodErrorFormatter(error)]);
      }

      this.observability.logger.info('Retrieved record in table', {
        tableName: this.tableAttributes.name,
        key: this.tableAttributes.hashKey,
        value: keyValue,
        result,
      });
      return data;
    } catch (error) {
      this.observability.logger.error('Failure in getting record for table', {
        tableName: this.tableAttributes.name,
        error: this.observability.formatError(error),
      });
      throw error;
    }
  }

  public async deleteRecord(partitionKeyValue: string, sortKeyValue?: string): Promise<void> {
    this.observability.logger.info('Deleting record in table', {
      tableName: this.tableAttributes.name,
      key: this.tableAttributes.hashKey,
      partitionKeyValue: partitionKeyValue,
      sortKeyValue: sortKeyValue,
    });

    if (sortKeyValue && !this.tableAttributes.rangeKey) {
      const errMsg = 'A sort key value has been used for a table with no sort key';
      this.observability.logger.error(errMsg);
      throw new ServiceMisconfigurationError([errMsg]);
    }

    if (this.tableAttributes.rangeKey && !sortKeyValue) {
      const errMsg = 'Table requires a sort key to delete record, but none was provided';
      this.observability.logger.error(errMsg);
      throw new ServiceMisconfigurationError([errMsg]);
    }

    const params: DeleteItemCommandInput = {
      TableName: this.tableAttributes.name,
      Key: marshall({
        [this.tableAttributes.hashKey]: partitionKeyValue,
        // Adds sort key to params if the table requires a sort key
        ...(this.tableAttributes.rangeKey && sortKeyValue ? { [this.tableAttributes.rangeKey]: sortKeyValue } : {}),
      }),
      ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
    };

    try {
      await this.observeCapacity(this.deleteRecord.name, this.client.deleteItem(params));
      this.observability.logger.info('Successfully deleted record in table', {
        tableName: this.tableAttributes.name,
        key: this.tableAttributes.hashKey,
      });
    } catch (error) {
      this.observability.logger.error('Failure in deleting record in table', {
        tableName: this.tableAttributes.name,
        key: this.tableAttributes.hashKey,
        error: this.observability.formatError(error),
      });
      throw error;
    }
  }

  public async getRecords(
    filter?: { field: string; value: string },
    indexName?: string
  ): Promise<z.infer<RecordSchema>[]> {
    const params: ScanCommandInput = {
      TableName: this.tableAttributes.name,
      ...(filter && {
        FilterExpression: '#filterField = :filterValue',
        ExpressionAttributeNames: { '#filterField': filter.field },
        ExpressionAttributeValues: marshall({ ':filterValue': filter.value }),
        IndexName: indexName,
        ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
      }),
    };

    try {
      const Items = await this.collectAllPages(this.getRecords.name, indexName, (ExclusiveStartKey) =>
        this.client.scan({ ...params, ExclusiveStartKey })
      );
      if (Items.length === 0) {
        return [];
      }

      return this.parseArrayOfRecords(Items);
    } catch (error) {
      this.observability.logger.error('Failure in getting records for table', {
        tableName: this.tableAttributes.name,
        error: this.observability.formatError(error),
      });
      throw error;
    }
  }

  public async getRecordsQuery(
    filter?: { field: string; value: string },
    indexName?: string
  ): Promise<z.infer<RecordSchema>[]> {
    const params: QueryCommandInput = {
      TableName: this.tableAttributes.name,
      ...(filter && {
        KeyConditionExpression: `${filter.field} = :filterValue`,
        ExpressionAttributeValues: marshall({ ':filterValue': filter.value }),
        IndexName: indexName,
        ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
      }),
    };

    try {
      const Items = await this.collectAllPages(this.getRecordsQuery.name, indexName, (ExclusiveStartKey) =>
        this.client.query({ ...params, ExclusiveStartKey })
      );
      if (Items.length === 0) {
        return [];
      }
      return this.parseArrayOfRecords(Items);
    } catch (error) {
      this.observability.logger.error('Failure in getting records (query) for table', {
        tableName: this.tableAttributes.name,
        error: this.observability.formatError(error),
      });
      throw error;
    }
  }

  /**
   * DynamoDB returns at most 1MB per query or scan, so pages are requested until LastEvaluatedKey is absent and the
   * items from every page are returned together. A warning is logged when more than one page was needed.
   */
  private async collectAllPages(
    label: string,
    indexName: string | undefined,
    fetchPage: (exclusiveStartKey?: Record<string, AttributeValue>) => Promise<{
      Items?: Record<string, AttributeValue>[];
      LastEvaluatedKey?: Record<string, AttributeValue>;
      ConsumedCapacity?: ConsumedCapacity;
    }>
  ): Promise<Record<string, AttributeValue>[]> {
    const items: Record<string, AttributeValue>[] = [];
    let exclusiveStartKey: Record<string, AttributeValue> | undefined;
    let pageCount = 0;

    do {
      const { Items, LastEvaluatedKey } = await this.observeCapacity(label, fetchPage(exclusiveStartKey));
      items.push(...(Items ?? []));
      exclusiveStartKey = LastEvaluatedKey;
      pageCount++;
    } while (exclusiveStartKey);

    if (pageCount > 1) {
      this.observability.logger.warn('DynamoDB results paginated beyond the first page', {
        label,
        tableName: this.tableAttributes.name,
        indexName,
        pageCount,
      });
    }

    return items;
  }

  public async incrementRecord(record: z.infer<RecordSchema>, counter: string): Promise<void> {
    this.observability.logger.info('Incrementing record in table', { tableName: this.tableAttributes.name });

    try {
      const keyValue = record[this.tableAttributes.hashKey as keyof z.infer<RecordSchema>];
      if (!keyValue) {
        this.observability.logger.error('No key value was found in table', {
          tableName: this.tableAttributes.name,
          key: this.tableAttributes.hashKey,
        });
        throw new ServiceMisconfigurationError([
          `No key value was found in table: ${this.tableAttributes.name}, with key ${this.tableAttributes.hashKey}`,
        ]);
      }

      // Will increment the item if the key exists, or create an item with value 1 if not
      const updateExpression = `set #counter = if_not_exists(#counter, :start_value) + :incr`;

      const expressionAttributeNames = { '#counter': counter };
      const expressionAttributeValues = {
        ':incr': { N: '1' },
        ':start_value': { N: '0' },
      };

      const params: UpdateItemCommandInput = {
        TableName: this.tableAttributes.name,
        Key: marshall({
          [this.tableAttributes.hashKey]: keyValue,
        }),
        ExpressionAttributeNames: expressionAttributeNames,
        ExpressionAttributeValues: expressionAttributeValues,
        UpdateExpression: updateExpression,
        ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
      };

      await this.observeCapacity(this.incrementRecord.name, this.client.updateItem(params));
      this.observability.logger.info('Successfully incremented record in table', {
        tableName: this.tableAttributes.name,
      });
    } catch (error) {
      this.observability.logger.error('Failure in adding record or incrementing in table', {
        error: this.observability.formatError(error),
        tableName: this.tableAttributes.name,
      });
      throw error;
    }
  }

  // Generates expiration field that can be injected as partial into create/update calls
  // When expirationAttribute is not set, or expirationDurationInSeconds is 0 - empty object is returned instead
  protected createExpirationDatePartial(expirationInDays?: number): Partial<z.infer<RecordSchema>> {
    if (this.tableAttributes.expirationAttribute && expirationInDays) {
      return {
        [this.tableAttributes.expirationAttribute]: DateInSeconds.now() + expirationInDays * 24 * 60 * 60,
      } as Partial<z.infer<RecordSchema>>;
    }

    if (
      this.tableAttributes.expirationAttribute &&
      this.tableAttributes.expirationDurationInSeconds &&
      this.tableAttributes.expirationDurationInSeconds > 0
    ) {
      return {
        [this.tableAttributes.expirationAttribute]:
          DateInSeconds.now() + this.tableAttributes.expirationDurationInSeconds,
      } as Partial<z.infer<RecordSchema>>;
    }

    return {};
  }

  // Allows overwriting logic before triggers
  public beforeCreate(record: z.infer<RecordSchema>) {
    return {
      ...record,
      // Dynamically inject expiration date if table calls for it
      ...this.createExpirationDatePartial(),
    };
  }

  public beforeUpdate(partial: Partial<z.infer<RecordSchema>>, options?: { resetExpirationDate: boolean }) {
    return {
      ...partial,
      // Inject expiration date property dynamically during updates if relevant option has been set
      ...(options?.resetExpirationDate ? this.createExpirationDatePartial() : {}),
    };
  }

  private parseArrayOfRecords(items: Record<string, AttributeValue>[]): z.infer<RecordSchema>[] {
    return items.flatMap((rawItem) => {
      const unmarshaledItem = unmarshall(rawItem);
      const { data, error } = this.recordSchema.safeParse(unmarshaledItem);

      if (error) {
        this.observability.logger.error('Record in table failed to parse to record schema, filtering out record', {
          tableName: this.tableAttributes.name,
          key: this.tableAttributes.hashKey,
          value: unmarshaledItem[this.tableAttributes.hashKey] ?? undefined,
          zodErrors: zodErrorFormatter(error),
        });
        return [];
      }
      return [data];
    });
  }
}
