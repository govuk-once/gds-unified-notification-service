import { IAnalytics } from '@common/models/interfaces';
import { CampaignsDynamoRepository } from '@common/repositories/campaignsDynamoRepository';
import {
  DynamoTransactionService,
  TransactionConditionFailedError,
} from '@common/repositories/dynamodbTransactionService';
import { NotificationsDynamoRepository } from '@common/repositories/notificationsDynamoRepository';
import { ObservabilityService } from '@common/services/observabilityService';

// The event update is always the first update of the transaction, so its guard is the condition at this index
const EVENT_UPDATE_INDEX = 0;

/**
 * Applies analytics events to notifications. A campaign increment is only ever written in the same transaction as the
 * guarded event update, which makes the increment safe on redelivery as it is applied at most once per EventID too.
 */
export class NotificationEventService {
  constructor(
    protected readonly observability: ObservabilityService,
    protected readonly notifications: NotificationsDynamoRepository,
    protected readonly campaigns: CampaignsDynamoRepository,
    protected readonly transactions: DynamoTransactionService
  ) {}

  /**
   * Appends the event to the notification and, when the event has a CampaignID, increments the campaign counter in the
   * same transaction. Returns false when the event has already been applied, in which case nothing is written. Throws
   * NotFoundError when the notification does not exist.
   */
  public async applyEvent(event: IAnalytics): Promise<boolean> {
    if (!event.CampaignID) {
      this.observability.logger.debug('Applying event to notification', { NotificationID: event.NotificationID });
      return this.notifications.applyEvent(event);
    }

    this.observability.logger.debug('Applying event to notification and incrementing campaign in a transaction', {
      NotificationID: event.NotificationID,
      CampaignID: event.CampaignID,
    });
    try {
      await this.transactions.transact([
        this.notifications.buildApplyEventUpdate(event),
        this.campaigns.buildIncrementCampaignUpdate(
          event.CampaignID,
          event.OrganisationID,
          event.DepartmentID,
          event.Event
        ),
      ]);
      return true;
    } catch (error) {
      if (error instanceof TransactionConditionFailedError && error.index === EVENT_UPDATE_INDEX) {
        return this.notifications.resolveApplyEventConditionFailure(error.item, event);
      }
      throw error;
    }
  }
}
