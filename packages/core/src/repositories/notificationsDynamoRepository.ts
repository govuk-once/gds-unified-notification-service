import {
  AttributeValue,
  ConditionalCheckFailedException,
  DynamoDB,
  ReturnConsumedCapacity,
  ReturnValuesOnConditionCheckFailure,
  Update,
} from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { NotFoundError } from '@common/models/Errors/NotFoundError';
import { DynamodbRepository } from '@common/repositories/dynamodbRepository';
import {
  IDynamoAttributes,
  IDynamoAttributesSchema,
  IMessageRecord,
  IMessageRecordSchema,
  IProcessedMessageRecord,
  IProcessedMessageRecordSchema,
} from '@common/repositories/interfaces';
import { ConfigurationService, ObservabilityService } from '@common/services';
import { IAnalytics } from '@common/models/interfaces';
import SSMParameters from '@shared/ssmParameter';

const recordSchema = IMessageRecordSchema;

// String set of the EventIDs already appended to Events, used to make applying an event safe on redelivery. Not part of the
// record schema, so it is stripped from every record read through the repository
export const APPLIED_EVENT_IDS_ATTRIBUTE = 'AppliedEventIDs';

export class NotificationsDynamoRepository extends DynamodbRepository<typeof recordSchema> {
  protected recordSchema = recordSchema;

  constructor(
    protected readonly config: ConfigurationService,
    protected readonly observability: ObservabilityService,
    protected readonly client: DynamoDB,
    protected readonly tableAttributes: IDynamoAttributes
  ) {
    super(config, observability, client, tableAttributes);
  }

  static async create(config: ConfigurationService, observability: ObservabilityService, client: DynamoDB) {
    return new NotificationsDynamoRepository(
      config,
      observability,
      client,
      await config.getParameter(SSMParameters.Table.Message.Attributes, IDynamoAttributesSchema)
    );
  }

  /**
   * Builds the update that appends the event to the notification's Events list. It is guarded so the event is applied
   * at most once per EventID and only to a notification that exists. When the guard fails the existing item is
   * returned, for resolveApplyEventConditionFailure to tell the two cases apart.
   */
  public buildApplyEventUpdate(event: IAnalytics): Update {
    const { name: tableName, hashKey } = this.tableAttributes;

    return {
      TableName: tableName,
      Key: marshall({ [hashKey]: event.NotificationID }),
      ConditionExpression: 'attribute_exists(#key) AND NOT contains(#applied, :eventID)',
      UpdateExpression: 'SET #events = list_append(#events, :events) ADD #applied :eventIDs',
      ExpressionAttributeNames: {
        '#key': hashKey,
        '#events': 'Events',
        '#applied': APPLIED_EVENT_IDS_ATTRIBUTE,
      },
      ExpressionAttributeValues: marshall(
        { ':events': [event], ':eventID': event.EventID, ':eventIDs': new Set([event.EventID]) },
        { removeUndefinedValues: true }
      ),
      ReturnValuesOnConditionCheckFailure: ReturnValuesOnConditionCheckFailure.ALL_OLD,
    };
  }

  /**
   * Appends the event to the notification's Events list on its own, for events with no linked writes. Returns false
   * when the event has already been applied, and throws NotFoundError when the notification does not exist.
   */
  public async applyEvent(event: IAnalytics): Promise<boolean> {
    const logAttributes = this.applyEventLogAttributes(event);

    try {
      await this.observeCapacity(
        this.applyEvent.name,
        this.client.updateItem({
          ...this.buildApplyEventUpdate(event),
          ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
        })
      );
      this.observability.logger.info('Successfully applied event to record in table', logAttributes);
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) {
        return this.resolveApplyEventConditionFailure(error.Item, event);
      }

      this.observability.logger.error('Failure in applying event to record in table', {
        ...logAttributes,
        error: this.observability.formatError(error),
      });
      throw error;
    }
  }

  /**
   * Resolves a failed buildApplyEventUpdate guard, whether the update was sent on its own or in a transaction. Returns
   * false when the existing item already holds the EventID, otherwise the notification does not exist and NotFoundError
   * is thrown.
   */
  public resolveApplyEventConditionFailure(item: Record<string, AttributeValue> | undefined, event: IAnalytics): false {
    const logAttributes = this.applyEventLogAttributes(event);
    const existing = item ? unmarshall(item) : undefined;

    if ((existing?.[APPLIED_EVENT_IDS_ATTRIBUTE] as Set<string> | undefined)?.has(event.EventID)) {
      this.observability.logger.info('Event has already been applied to record in table, skipping', logAttributes);
      return false;
    }

    this.observability.logger.error('Failure in applying event, record does not exist in table', logAttributes);
    throw new NotFoundError([
      `Notification ${event.NotificationID} does not exist in table ${this.tableAttributes.name}`,
    ]);
  }

  private applyEventLogAttributes(event: IAnalytics) {
    return { tableName: this.tableAttributes.name, NotificationID: event.NotificationID, EventID: event.EventID };
  }

  public async getProcessedMessageByID(NotificationID: string): Promise<IProcessedMessageRecord | undefined> {
    this.observability.logger.info('Retrieving message by notificationID and validating it has been processed', {
      NotificationID,
    });
    const messageRecords = await this.getRecord(NotificationID);

    this.observability.logger.debug('Parsing all message records against processed message schema');
    const { data } = IProcessedMessageRecordSchema.safeParse(messageRecords);

    this.observability.logger.info('Retrieved message record and validated schema');
    return data;
  }

  public async getProcessedMessages(externalUserID: string): Promise<IProcessedMessageRecord[]> {
    this.observability.logger.info('Retrieving all messages that have been processed for user');
    const messageRecords = await this.getRecordsQuery(
      {
        field: 'ExternalUserID',
        value: externalUserID,
      },
      'ExternalUserIDIndex'
    );

    this.observability.logger.debug('Parsing all message records against processed message schema');
    const { data } = IProcessedMessageRecordSchema.array().safeParse(messageRecords);

    this.observability.logger.info('Retrieved all message records and validated schema');
    return data ?? [];
  }

  public beforeCreate(record: IMessageRecord) {
    // Overrides before create function in dynamo repository using the IMessageRecord generic
    return {
      ...record,
      ...this.createExpirationDatePartial(record.RequestedDaysToExpire),
    };
  }
}
