import { MetricUnit } from '@aws-lambda-powertools/metrics';
import {
  HandlerDependencies,
  iocGetAnalyticsLogService,
  iocGetConfigurationService,
  iocGetNotificationEventService,
  iocGetObservabilityService,
} from '@common/ioc';
import { IAnalyticsSchema, IIdentifiableMessageSchema } from '@common/models/interfaces';
import { BatchQueueOperation } from '@common/operations/batchQueueOperation';
import { AnalyticsLogService, MetricsLabels, NotificationEventService, ObservabilityService } from '@common/services';
import { ConfigurationService } from '@common/services/configurationService';
import { SQSRecord } from 'aws-lambda';
import z from 'zod';

const requestBodySchema = IAnalyticsSchema;
const identifiableRecordSchema = z.object({ ...IIdentifiableMessageSchema.shape, NotificationID: z.uuid() });

/**
 * Lambda appending analytics events to the notification record, atomically with any campaign increment and at most
 * once per EventID, then exporting the event to the analytics log group. Failed exports are retried, so an event may be
 * exported more than once but is not missed
 * Sample event:
 {
  "Records": [
    {
      "messageId": "19dd0b57-b21e-4ac1-bd88-01bbb068cb78",
      "receiptHandle": "MessageReceiptHandle",
      "body": "{\"DepartmentID\":\"TEST01\",\"NotificationID\":\"not1\",\"EventID\":\"EVENT01\",\"Event\":\"VALIDATED\",\"EventDateTime\":\"2026-01-22T00:00:01Z\",\"APIGWExtendedID\":\"testExample\",\"CampaignID\":\"CAMP01\",\"EventReason\":\"testing\"}",
      "attributes": {
        "ApproximateReceiveCount": "1",
        "SentTimestamp": "1523232000000",
        "SenderId": "123456789012",
        "ApproximateFirstReceiveTimestamp": "1523232000001"
      },
      "messageAttributes": {},
      "md5OfBody": "{{{md5_of_body}}}",
      "eventSource": "aws:sqs",
      "eventSourceARN": "arn:aws:sqs:us-east-1:123456789012:MyQueue",
      "awsRegion": "us-east-1"
    }
  ]
}
 */

export class Analytics extends BatchQueueOperation<typeof requestBodySchema, typeof identifiableRecordSchema> {
  public operationId: string = 'analytics';

  public readonly requestBodySchema = requestBodySchema;
  public readonly identifiableRecordSchema = identifiableRecordSchema;

  public notificationEvents!: NotificationEventService;
  public analyticsLogService!: AnalyticsLogService;

  constructor(
    protected config: ConfigurationService,
    protected observability: ObservabilityService,
    dependencies?: () => HandlerDependencies<Analytics>
  ) {
    super(config, observability);
    this.injectDependencies(dependencies);
  }

  public recordHandler = async (record: SQSRecord) => {
    // Validate record and extract analytics event entry
    this.observability.logger.debug('Validating record as type analytics record.');
    const analyticsRecord = await this.validateRecord(record);
    const entry = analyticsRecord.body;

    this.observability.logger.debug('Applying analytics event to notification record.', {
      NotificationID: entry.NotificationID,
      CampaignID: entry.CampaignID,
      Status: entry.Event,
    });
    const applied = await this.notificationEvents.applyEvent(entry);

    if (!applied) {
      this.observability.logger.info('Analytics event has already been applied, exporting it again', {
        NotificationID: entry.NotificationID,
        EventID: entry.EventID,
      });
    }

    // Export event to log group
    this.observability.logger.debug('Adding analytics event to log group', {
      NotificationID: entry.NotificationID,
      Status: entry.Event,
    });
    try {
      await this.analyticsLogService.logAnalytics(entry);
    } catch (error) {
      this.observability.logger.error('Failed to export analytics event to log group', {
        NotificationID: entry.NotificationID,
        EventID: entry.EventID,
        error: this.observability.formatError(error),
      });
      this.observability.metrics.addMetric(MetricsLabels.ANALYTICS_LOG_EXPORT_FAILED, MetricUnit.Count, 1);
      throw error;
    }
  };

  protected async onStart(): Promise<void> {}

  protected async onError(): Promise<void> {}

  protected async onSuccess(): Promise<void> {}

  protected batchItemFailureMetric(batchItemFailuresCount: number) {
    this.observability.metrics.addMetric(
      MetricsLabels.BATCH_ITEM_FAILURES_ANALYTICS,
      MetricUnit.Count,
      batchItemFailuresCount
    );
  }
}

export const handler = new Analytics(iocGetConfigurationService(), iocGetObservabilityService(), () => ({
  notificationEvents: iocGetNotificationEventService(),
  analyticsLogService: iocGetAnalyticsLogService(),
})).handler();
