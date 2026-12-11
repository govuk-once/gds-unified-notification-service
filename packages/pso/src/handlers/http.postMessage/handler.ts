import {
  AnalyticsEventFromIMessage,
  AnalyticsService,
  APIHandler,
  ConfigurationService,
  FeatureFlags,
  HandlerDependencies,
  IMessageRecord,
  iocGetAnalyticsService,
  iocGetConfigurationService,
  iocGetNotificationDynamoRepository,
  iocGetObservabilityService,
  iocGetProcessingQueueService,
  iocGetValidationService,
  NotificationsDynamoRepository,
  ObservabilityService,
  ProcessingQueueService,
  type ITypedRequestEvent,
  type ITypedRequestResponse,
} from '@common';
import { psoAuthorizerSchema } from '@common/middlewares/interfaces/IAuthorizer';
import { ConflictError, NotificationStateEnum } from '@common/models';
import { ValidationService } from '@common/services/validationService';
import { IMessage, IValidateMessageSchema } from '@common/models/interfaces';
import type { Context } from 'aws-lambda';
import z from 'zod';

const requestBodySchema = z
  .array(IValidateMessageSchema.strict())
  .min(1)
  .superRefine((messages, ctx) => {
    // Checks for duplicate notificationIDs
    const seen = new Set<string>();
    for (let i = 0; i < messages.length; i++) {
      const id = messages[i].NotificationID;
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Duplicate NotificationIDs are not allowed',
          path: [i, 'NotificationID'],
        });
        return;
      }
      seen.add(id);
    }
  });
const responseBodySchema = z.array(z.object({ NotificationID: z.string() })).or(z.object());
const authorizerSchema = psoAuthorizerSchema;

/**
 * Lambda handling incoming messages from a api request
 * - Validates input against zod schema
 *   - Stores messages into notifications dynamodb
 * - Fires analytics events
 * - Pushes messages into processing queue
 * 
 * Sample event received by Lambda from API Gateway
{
  "body": "[{\"NotificationID\":\"200f6248-ed5b-4b73-be0b-4e9a2f8636e0\",\"DepartmentID\":\"DEP01\",\"UserID\":\"USER_ID\",\"CampaignID\":\"CAM_ID\",\"MessageTitle\":\"You have a new Message\",\"MessageBody\":\"Open Notification Centre to read your notifications\",\"NotificationTitle\":\"You have a new Notification\",\"NotificationBody\":\"Here is the Notification body.\"}]",
  "headers": {
    "Content-Type": "application/json"
  },
  "requestContext": {
    "requestId": "c6af9ac6-7b61-11e6-9a41-93e8deadbeef",
    "requestTimeEpoch": 1428582896000,
    "authorizer": { "Organization": "ORG01", "OrganisationConfig": "{\"MessageRetention\":{\"Allowed\":false},\"Channels\":[]}" }
  }
}
* Sample post body:
    {
      "NotificationID": "200f6248-ed5b-4b73-be0b-4e9a2f8636e0",
      "DepartmentID": "DEP01",
      "UserID": "USER_ID",
      "CampaignID:" "CAM_ID"
      "MessageTitle": "You have a new Message",
      "MessageBody": "Open Notification Centre to read your notifications",
      "NotificationTitle": "You have a new Notification",
      "NotificationBody": "Here is the Notification body."
    }
 */

export class PostMessage extends APIHandler<
  typeof requestBodySchema,
  typeof responseBodySchema,
  typeof authorizerSchema
> {
  public operationId: string = 'postMessage';
  public requestBodySchema = requestBodySchema;
  public responseBodySchema = responseBodySchema;
  public authorizerSchema = authorizerSchema;

  public analyticsService!: AnalyticsService;
  public featureFlags!: FeatureFlags;
  public notificationsDynamoRepository!: NotificationsDynamoRepository;
  public processingQueue!: ProcessingQueueService;
  public validationService!: ValidationService;

  constructor(
    protected config: ConfigurationService,
    protected observability: ObservabilityService,
    dependencies?: () => HandlerDependencies<PostMessage>
  ) {
    super(observability);
    this.injectDependencies(dependencies);
  }

  public async implementation(
    event: ITypedRequestEvent<z.infer<typeof requestBodySchema>, z.infer<typeof authorizerSchema>>,
    context: Context
  ): Promise<ITypedRequestResponse<z.infer<typeof responseBodySchema>>> {
    this.observability.logger.info('Received request', {
      path: event.path,
      organisationID: event.requestContext.authorizer.Organization,
      requestId: context.awsRequestId,
    });

    const organisationID = event.requestContext.authorizer.Organization;
    const organisationConfig = event.requestContext.authorizer.OrganisationConfig;

    const messages: IMessage[] = event.body.map((body) => ({
      ...body,
      OrganisationID: organisationID,
    }));

    // Validates all messages & reject request when contents or configurations are unsupported
    this.validationService.messageValidation(messages, organisationConfig);

    if (this.featureFlags.additionalIdempotencyCheck) {
      const existingRecords = await Promise.all(
        messages.map((msg) => this.notificationsDynamoRepository.getRecord(msg.NotificationID))
      );
      const duplicateIDs = messages.filter((_, i) => existingRecords[i] !== null).map((msg) => msg.NotificationID);

      if (duplicateIDs.length > 0) {
        this.observability.logger.warn('Rejecting request - NotificationIDs already exist', { duplicateIDs });
        throw new ConflictError(duplicateIDs.map((id) => `NotificationID already exists: ${id}`));
      }
    }

    // Create a record of message in DynamoDB before publishing to analytics
    // when the analytics lambda processes the the VALIDATED_API_CALL event, it will append to the Events
    this.observability.logger.debug('Creating record of validated messages that have been passed to queue.');
    await this.notificationsDynamoRepository.createRecordBatch(
      messages.map(({ ExpiresInDays, ...body }): IMessageRecord => ({
        ...body,
        APIGWExtendedID: event.requestContext.requestId,
        ReceivedDateTime: new Date(event.requestContext.requestTimeEpoch).toISOString(),
        ValidatedDateTime: new Date().toISOString(),
        RequestedDaysToExpire: ExpiresInDays,
        Events: [],
      }))
    );

    // Publish analytics & push items to the processing queue
    this.observability.logger.debug('Publishing analytics events for validated messages.');
    await this.analyticsService.publishMultipleEvents(
      messages.map((body): AnalyticsEventFromIMessage => ({
        ...body,
        APIGWExtendedID: event.requestContext.requestId,
      })),
      NotificationStateEnum.VALIDATED_API_CALL
    );

    // Requeue messages which passed validation to next stage
    this.observability.logger.debug('Requeuing validated message to process queue.');
    await this.processingQueue.publishMessageBatch(messages);

    this.observability.logger.info('Successful request - returning 202');
    // Return placeholder status
    return {
      body: event.body.map((x) => {
        return {
          NotificationID: x.NotificationID,
        };
      }),
      statusCode: 202,
    };
  }
}

export const handler = new PostMessage(iocGetConfigurationService(), iocGetObservabilityService(), () => ({
  analyticsService: iocGetAnalyticsService(),
  featureFlags: iocGetConfigurationService().getFeatureFlags(),
  notificationsDynamoRepository: iocGetNotificationDynamoRepository(),
  processingQueue: iocGetProcessingQueueService(),
  validationService: iocGetValidationService(),
})).handler();
