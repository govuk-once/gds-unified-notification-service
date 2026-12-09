import { ChannelsEnum, NotificationStateEnum } from '@common/models';
import { PostMessage } from '@pso/handlers/http.postMessage/handler';
import {
  iocSpies,
  mockAPIPostMessageEvent,
  mockEventContext,
  mockIMessage_NoOrgID,
  mockPsoAPIEventWithChannelsControl,
  mockPsoAPIEventWithDeeplinks,
  mockPsoAPIEventWithMessageRetention,
  mockServicesExpectedBehaviour,
  mockUnauthorizedPsoAPIEvent,
} from '@test/mocks';
import { Context } from 'aws-lambda';
import { FeatureFlags } from '@common/services/interfaces/featureFlags';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });

vi.mock('@common/services', { spy: true });
vi.mock('@common/repositories', { spy: true });

describe('PostMessage Handler', async () => {
  let instance: PostMessage;
  let handler: ReturnType<typeof PostMessage.prototype.handler>;
  type EventType = Parameters<typeof handler>[0];

  // Initialize mock services, clients, and repositories
  const { observabilityMocks, serviceMocks } = await iocSpies();

  // Test fixtures
  let context: Context;
  let event: EventType;

  const message = mockIMessage_NoOrgID();
  const defaultFeatureFlags: FeatureFlags = {
    messageRetention: true,
    additionalIdempotencyCheck: false,
  };
  let featureFlags = defaultFeatureFlags;

  beforeEach(() => {
    // Reset all mock
    vi.resetAllMocks();
    vi.useRealTimers();
    featureFlags = defaultFeatureFlags;

    // Test fixtures
    context = mockEventContext('postMessage');
    event = mockAPIPostMessageEvent([message]) as unknown as EventType;

    // Mock SSM store and services responses
    mockServicesExpectedBehaviour(serviceMocks);

    // Mocking retrieving store apiKey
    instance = new PostMessage(serviceMocks.configurationServiceMock, observabilityMocks, () => ({
      analyticsService: Promise.resolve(serviceMocks.analyticsServiceMock),
      featureFlags: Promise.resolve(featureFlags),
      notificationsDynamoRepository: Promise.resolve(serviceMocks.notificationsDynamoRepositoryMock),
      processingQueue: Promise.resolve(serviceMocks.processingQueueServiceMock),
      validationService: Promise.resolve(serviceMocks.validationServiceMock),
    }));
    handler = instance.handler();
  });

  it('should have the correct operationId', () => {
    // Assert
    expect(instance.operationId).toBe('postMessage');
  });

  it('should send messages to processing queue.', async () => {
    // Act
    await handler(event, context);

    // Assert
    expect(serviceMocks.processingQueueServiceMock.publishMessageBatch).toHaveBeenCalledWith([
      { ...message, OrganisationID: 'ORG01' },
    ]);
  });

  it('should stamp OrganisationID from the mTLS cert onto queued, recorded and analytics messages', async () => {
    // Act
    await handler(event, context);

    // Assert
    expect(serviceMocks.processingQueueServiceMock.publishMessageBatch).toHaveBeenCalledWith([
      { ...message, OrganisationID: 'ORG01' },
    ]);
    expect(serviceMocks.analyticsServiceMock.publishMultipleEvents).toHaveBeenCalledWith(
      [
        {
          ...message,
          OrganisationID: 'ORG01',
          APIGWExtendedID: event.requestContext.requestId,
        },
      ],
      NotificationStateEnum.VALIDATED_API_CALL
    );
    expect(serviceMocks.notificationsDynamoRepositoryMock.createRecordBatch).toHaveBeenCalledWith([
      expect.objectContaining({ OrganisationID: 'ORG01' }),
    ]);
  });

  it('should return 400 when mTLS certificate does not resolve an organisation', async () => {
    // Arrange
    const unauthorizedEvent = mockUnauthorizedPsoAPIEvent(message) as unknown as EventType;

    // Act
    const result = await handler(unauthorizedEvent, context);

    // Assert
    expect(result.statusCode).toEqual(400);
    expect(serviceMocks.notificationsDynamoRepositoryMock.createRecordBatch).not.toHaveBeenCalled();
  });

  it('should make a record of notifications messages', async () => {
    // Arrange
    vi.useFakeTimers();
    const date = new Date();
    vi.setSystemTime(date);

    // Act
    await handler(event, context);

    // Assert
    expect(serviceMocks.notificationsDynamoRepositoryMock.createRecordBatch).toHaveBeenCalledWith([
      {
        ...message,
        OrganisationID: 'ORG01',
        APIGWExtendedID: event.requestContext.requestId,
        ReceivedDateTime: new Date(event.requestContext.requestTimeEpoch).toISOString(),
        ValidatedDateTime: date.toISOString(),
        Events: [],
      },
    ]);
  });

  it('should make a record using deeplinkUrl in days if given in payload', async () => {
    // Arrange
    vi.useFakeTimers();
    const date = new Date();
    vi.setSystemTime(date);
    const messageWithDeeplinkURL = { ...message, DeeplinkURL: 'govuk://travel' };
    const eventWithDeeplinkURL = mockPsoAPIEventWithDeeplinks([messageWithDeeplinkURL]) as unknown as EventType;

    // Act
    await handler(eventWithDeeplinkURL, context);

    // Assert
    expect(serviceMocks.notificationsDynamoRepositoryMock.createRecordBatch).toHaveBeenCalledWith([
      {
        ...message,
        OrganisationID: 'ORG01',
        APIGWExtendedID: event.requestContext.requestId,
        ReceivedDateTime: new Date(event.requestContext.requestTimeEpoch).toISOString(),
        ValidatedDateTime: date.toISOString(),
        DeeplinkURL: 'govuk://travel',
        Events: [],
      },
    ]);
  });

  it('should make a record using expire in days if given in payload', async () => {
    // Arrange
    vi.useFakeTimers();
    const date = new Date();
    vi.setSystemTime(date);
    const messageWithExpiresInDay = { ...message, ExpiresInDays: 25 };
    const eventWithExpiresInDay = mockPsoAPIEventWithMessageRetention([
      messageWithExpiresInDay,
    ]) as unknown as EventType;

    // Act
    await handler(eventWithExpiresInDay, context);

    // Assert
    expect(serviceMocks.notificationsDynamoRepositoryMock.createRecordBatch).toHaveBeenCalledWith([
      {
        ...message,
        OrganisationID: 'ORG01',
        APIGWExtendedID: event.requestContext.requestId,
        ReceivedDateTime: new Date(event.requestContext.requestTimeEpoch).toISOString(),
        ValidatedDateTime: date.toISOString(),
        RequestedDaysToExpire: 25,
        Events: [],
      },
    ]);
  });

  it('should reject any notification where the ExpiresInDays is a negative', async () => {
    // Arrange
    const messageWithInvalidExpiresInDays = {
      ...message,
      ExpiresInDays: -1,
    };
    const eventWithInvalidExpiresInDays = mockAPIPostMessageEvent([
      messageWithInvalidExpiresInDays,
    ]) as unknown as EventType;

    // Act
    const result = await handler(eventWithInvalidExpiresInDays, context);

    // Assert
    expect(result).toEqual(
      expect.objectContaining({
        body: JSON.stringify({
          Status: 400,
          HttpError: 'BadRequest',
          Errors: ['Too small: expected number to be >0 → at 0.ExpiresInDays.'],
        }),
        statusCode: 400,
      })
    );
  });

  it('should reject any notification where the ExpiresInDays is a float', async () => {
    // Arrange
    const messageWithInvalidExpiresInDays = {
      ...message,
      ExpiresInDays: 0.5,
    };
    const eventWithInvalidExpiresInDays = mockAPIPostMessageEvent([
      messageWithInvalidExpiresInDays,
    ]) as unknown as EventType;

    // Act
    const result = await handler(eventWithInvalidExpiresInDays, context);

    // Assert
    expect(result).toEqual(
      expect.objectContaining({
        body: JSON.stringify({
          Status: 400,
          HttpError: 'BadRequest',
          Errors: ['Invalid input: expected int, received number → at 0.ExpiresInDays.'],
        }),
        statusCode: 400,
      })
    );
  });

  it('should send VALIDATED_API_CALL event to analytics queue.', async () => {
    // Act
    await handler(event, context);

    // Assert
    expect(serviceMocks.analyticsServiceMock.publishMultipleEvents).toHaveBeenCalledWith(
      [{ ...message, OrganisationID: 'ORG01', APIGWExtendedID: event.requestContext.requestId }],
      NotificationStateEnum.VALIDATED_API_CALL
    );
  });

  it('should return 409 and skip processing when a notification ID already exists', async () => {
    // Arrange
    featureFlags = { ...defaultFeatureFlags, additionalIdempotencyCheck: true };
    const existingRecord = { ...message, OrganisationID: 'ORG01', Events: [] };
    vi.spyOn(serviceMocks.notificationsDynamoRepositoryMock, 'getRecord').mockResolvedValue(existingRecord);

    // Act
    const result = await handler(event, context);

    // Assert
    expect(result.statusCode).toEqual(409);
    expect(JSON.parse(result.body)).toEqual({
      Status: 409,
      HttpError: 'Conflict',
      Errors: [`NotificationID already exists: ${message.NotificationID}`],
    });
    expect(serviceMocks.analyticsServiceMock.publishMultipleEvents).not.toHaveBeenCalled();
    expect(serviceMocks.processingQueueServiceMock.publishMessageBatch).not.toHaveBeenCalled();
    expect(serviceMocks.notificationsDynamoRepositoryMock.createRecordBatch).not.toHaveBeenCalled();
  });

  it('should skip the DynamoDB lookup when additional idempotency check is disabled', async () => {
    // Act
    const result = await handler(event, context);

    // Assert
    expect(result.statusCode).toEqual(202);
    expect(serviceMocks.notificationsDynamoRepositoryMock.getRecord).not.toHaveBeenCalled();
  });

  it('should return 202 when idempotency check is enabled and no notification IDs exist', async () => {
    // Arrange
    featureFlags = { ...defaultFeatureFlags, additionalIdempotencyCheck: true };
    vi.spyOn(serviceMocks.notificationsDynamoRepositoryMock, 'getRecord').mockResolvedValue(null);

    // Act
    const result = await handler(event, context);

    // Assert
    expect(result.statusCode).toEqual(202);
    expect(serviceMocks.notificationsDynamoRepositoryMock.getRecord).toHaveBeenCalledWith(message.NotificationID);
  });

  it('should reject a mixed batch and list only the existing notification IDs', async () => {
    // Arrange
    featureFlags = { ...defaultFeatureFlags, additionalIdempotencyCheck: true };
    const existingMessage = { ...message, NotificationTitle: 'Existing notification' };
    const newMessage = {
      ...message,
      NotificationID: '6be48fa7-7a49-46c4-9730-792c105daf6b',
      NotificationTitle: 'New notification',
    };
    const eventWithMixedBatch = mockAPIPostMessageEvent([existingMessage, newMessage]) as unknown as EventType;
    const existingRecord = { ...existingMessage, OrganisationID: 'ORG01', Events: [] };
    vi.spyOn(serviceMocks.notificationsDynamoRepositoryMock, 'getRecord').mockImplementation((notificationID) =>
      Promise.resolve(notificationID === existingMessage.NotificationID ? existingRecord : null)
    );

    // Act
    const result = await handler(eventWithMixedBatch, context);

    // Assert
    expect(result.statusCode).toEqual(409);
    expect(JSON.parse(result.body)).toEqual({
      Status: 409,
      HttpError: 'Conflict',
      Errors: [`NotificationID already exists: ${existingMessage.NotificationID}`],
    });
    expect(serviceMocks.notificationsDynamoRepositoryMock.getRecord).toHaveBeenCalledTimes(2);
    expect(serviceMocks.analyticsServiceMock.publishMultipleEvents).not.toHaveBeenCalled();
    expect(serviceMocks.processingQueueServiceMock.publishMessageBatch).not.toHaveBeenCalled();
    expect(serviceMocks.notificationsDynamoRepositoryMock.createRecordBatch).not.toHaveBeenCalled();
  });

  it('should return a status 202 and list of NotificationIDs when call is successful.', async () => {
    // Act
    const result = await handler(event, context);

    // Assert
    expect(result.statusCode).toEqual(202);
    expect(JSON.parse(result.body)).toEqual([{ NotificationID: message.NotificationID }]);
  });

  it('should accept a message with Channel set to PUSH_NOTIFICATION_AND_MESSAGE_CENTRE', async () => {
    // Arrange
    const messageWithChannel = {
      ...message,
      Channel: ChannelsEnum.PUSH_NOTIFICATION_AND_MESSAGE_CENTRE,
    };
    const eventWithChannel = mockPsoAPIEventWithChannelsControl([messageWithChannel]) as unknown as EventType;

    // Act
    const result = await handler(eventWithChannel, context);

    // Assert
    expect(result.statusCode).toEqual(202);
    expect(JSON.parse(result.body)).toEqual([{ NotificationID: message.NotificationID }]);
  });

  it('should accept a message with Channel set to MESSAGE_CENTRE_ONLY', async () => {
    // Arrange
    const messageWithChannel = {
      ...message,
      Channel: ChannelsEnum.MESSAGE_CENTRE_ONLY,
    };
    const eventWithChannel = mockPsoAPIEventWithChannelsControl([messageWithChannel]) as unknown as EventType;

    // Act
    const result = await handler(eventWithChannel, context);

    // Assert
    expect(result.statusCode).toEqual(202);
    expect(JSON.parse(result.body)).toEqual([{ NotificationID: messageWithChannel.NotificationID }]);
  });

  it('should accept a message when Channel is omitted', async () => {
    // Arrange
    const eventWithChannel = mockPsoAPIEventWithChannelsControl([message]) as unknown as EventType;

    // Act
    const result = await handler(eventWithChannel, context);

    // Assert
    expect(result.statusCode).toEqual(202);
  });

  it('should create a message record with channel when provided in payload', async () => {
    // Arrange
    vi.useFakeTimers();
    const date = new Date();
    vi.setSystemTime(date);
    const messageWithChannel = {
      ...message,
      Channel: ChannelsEnum.PUSH_NOTIFICATION_AND_MESSAGE_CENTRE,
    };
    const eventWithChannel = mockPsoAPIEventWithChannelsControl([messageWithChannel]) as unknown as EventType;

    // Act
    await handler(eventWithChannel, context);

    // Assert
    expect(serviceMocks.notificationsDynamoRepositoryMock.createRecordBatch).toHaveBeenCalledWith([
      {
        ...message,
        Channel: 'PUSH_NOTIFICATION_AND_MESSAGE_CENTRE',
        OrganisationID: 'ORG01',
        APIGWExtendedID: 'c6af9ac6-7b61-11e6-9a41-93e8deadbeef',
        ReceivedDateTime: new Date(1428582896000).toISOString(),
        ValidatedDateTime: date.toISOString(),
        Events: [],
      },
    ]);
  });

  it('should return 400 when the request contains messages with duplicate notificationIDs', async () => {
    // Arrange
    const firstMessage = { ...message, NotificationTitle: 'Title 1A' };
    const secondMessage = {
      ...message,
      NotificationID: '6be48fa7-7a49-46c4-9730-792c105daf6b',
      NotificationTitle: 'Title 2',
    };
    const lastMessage = { ...message, NotificationTitle: 'Title 1B' };
    const eventWithDuplicateNotificationID = mockAPIPostMessageEvent([
      firstMessage,
      secondMessage,
      lastMessage,
    ]) as unknown as EventType;

    // Act
    const result = await handler(eventWithDuplicateNotificationID, context);

    // Assert
    expect(result.statusCode).toEqual(400);
    expect(JSON.parse(result.body)).toEqual({
      Status: 400,
      HttpError: 'BadRequest',
      Errors: ['Duplicate NotificationIDs are not allowed → at 2.NotificationID.'],
    });
  });

  it('should return 400 when Channel is an empty string', async () => {
    // Arrange
    const messageWithEmptyChannel = {
      ...message,
      Channel: '',
    };
    const eventWithEmptyChannel = mockAPIPostMessageEvent([messageWithEmptyChannel]) as unknown as EventType;

    // Act
    const result = await handler(eventWithEmptyChannel, context);

    // Assert
    expect(result.statusCode).toEqual(400);
    expect(JSON.parse(result.body)).toEqual({
      Status: 400,
      HttpError: 'BadRequest',
      Errors: [
        'Invalid option: expected one of \"PUSH_NOTIFICATION_AND_MESSAGE_CENTRE\"|\"MESSAGE_CENTRE_ONLY\" → at 0.Channel.',
      ],
    });
  });

  it('should return 400 when Channel is an invalid enum value', async () => {
    // Arrange
    const messageWithInvalidChannel = {
      ...message,
      Channel: 'INVALID_CHANNEL',
    };
    const eventWithInvalidChannel = mockAPIPostMessageEvent([messageWithInvalidChannel]) as unknown as EventType;

    // Act
    const result = await handler(eventWithInvalidChannel, context);

    // Assert
    expect(result.statusCode).toEqual(400);
    expect(JSON.parse(result.body)).toEqual({
      Status: 400,
      HttpError: 'BadRequest',
      Errors: [
        'Invalid option: expected one of \"PUSH_NOTIFICATION_AND_MESSAGE_CENTRE\"|\"MESSAGE_CENTRE_ONLY\" → at 0.Channel.',
      ],
    });
  });

  it('should return 400 when Channel is a lowercase variant of a valid enum', async () => {
    // Arrange
    const messageWithLowercaseChannel = {
      ...message,
      Channel: 'push_notification_and_message_centre',
    };
    const eventWithLowercaseChannel = mockAPIPostMessageEvent([messageWithLowercaseChannel]) as unknown as EventType;

    // Act
    const result = await handler(eventWithLowercaseChannel, context);

    // Assert
    expect(result.statusCode).toEqual(400);
    expect(JSON.parse(result.body)).toEqual({
      Status: 400,
      HttpError: 'BadRequest',
      Errors: [
        'Invalid option: expected one of \"PUSH_NOTIFICATION_AND_MESSAGE_CENTRE\"|\"MESSAGE_CENTRE_ONLY\" → at 0.Channel.',
      ],
    });
  });

  describe('authorizerMiddleware', () => {
    it('should return 202 when authorizer contains with MessageRetention not allowed OrganisationConfig', async () => {
      // Arrange
      const eventWithMessageRetention = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: {
            Organization: 'ORG01',
            OrganisationConfig: JSON.stringify({
              MessageRetention: {
                Allowed: false,
              },
            }),
          },
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventWithMessageRetention, context);

      // Assert
      expect(result.statusCode).toEqual(202);
    });

    it('should return 202 when authorizer contains with MessageRetention allowed and min max provided', async () => {
      // Arrange
      const eventWithMessageRetention = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: {
            Organization: 'ORG01',
            OrganisationConfig: JSON.stringify({
              MessageRetention: {
                Allowed: true,
                Min: 2,
                Max: 30,
              },
            }),
          },
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventWithMessageRetention, context);

      // Assert
      expect(result.statusCode).toEqual(202);
    });

    it('should return 202 when authorizer contains allow control channels', async () => {
      // Arrange
      const eventWithChannelControls = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: {
            Organization: 'ORG01',
            OrganisationConfig: JSON.stringify({
              Channels: ['PUSH_NOTIFICATION_AND_MESSAGE_CENTRE', 'MESSAGE_CENTRE_ONLY'],
            }),
          },
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventWithChannelControls, context);

      // Assert
      expect(result.statusCode).toEqual(202);
    });

    it('should return 202 when authorizer contains DeeplinkAllowList array', async () => {
      // Arrange
      const eventWithDeeplink = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: {
            Organization: 'ORG01',
            OrganisationConfig: JSON.stringify({
              DeeplinkAllowList: [
                {
                  protocol: 'https:',
                },
              ],
            }),
          },
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventWithDeeplink, context);

      // Assert
      expect(result.statusCode).toEqual(202);
    });

    it('should return 400 when authorizer does not match the authorizer schema', async () => {
      // Arrange
      const eventWithoutAuthorizer = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: undefined,
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventWithoutAuthorizer, context);

      // Assert
      expect(result.statusCode).toEqual(400);
      expect(JSON.parse(result.body)).toEqual({
        Status: 400,
        HttpError: 'BadRequest',
        Errors: [
          'Authorizer did not match expected schema',
          'Invalid input: expected object, received undefined → at .',
        ],
      });
    });

    it('should return 400 when authorizer does not contain Organization', async () => {
      // Arrange
      const eventWithoutOrganization = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: {
            OrganisationConfig: JSON.stringify({
              MessageRetention: {
                Allowed: false,
              },
              Channels: ['PUSH_NOTIFICATION_AND_MESSAGE_CENTRE', 'MESSAGE_CENTRE_ONLY'],
            }),
          },
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventWithoutOrganization, context);

      // Assert
      expect(result.statusCode).toEqual(400);
      expect(JSON.parse(result.body)).toEqual({
        Status: 400,
        HttpError: 'BadRequest',
        Errors: [
          'Authorizer did not match expected schema',
          'Invalid input: expected string, received undefined → at Organization.',
        ],
      });
    });

    it('should return 400 when authorizer does not contain OrganisationConfig', async () => {
      // Arrange
      const eventWithOrganisationConfig = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: {
            Organization: 'ORG01',
          },
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventWithOrganisationConfig, context);

      // Assert
      expect(result.statusCode).toEqual(400);
      expect(JSON.parse(result.body)).toEqual({
        Status: 400,
        HttpError: 'BadRequest',
        Errors: [
          'Authorizer did not match expected schema',
          'Invalid input: expected string, received undefined → at OrganisationConfig.',
        ],
      });
    });

    it('should fall back to defaults and return 202 when MessageRetention is invalid', async () => {
      // Arrange
      const eventMessageRetention = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: {
            Organization: 'ORG01',
            OrganisationConfig: JSON.stringify({
              MessageRetention: {
                Allowed: true,
              },
              Channels: ['PUSH_NOTIFICATION_AND_MESSAGE_CENTRE', 'MESSAGE_CENTRE_ONLY'],
            }),
          },
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventMessageRetention, context);

      // Assert
      expect(result.statusCode).toEqual(202);
    });

    it('should fall back to defaults and return 202 when authorizer contains unsupported Channels', async () => {
      // Arrange
      const eventWithoutSupportedChannels = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: {
            Organization: 'ORG01',
            OrganisationConfig: JSON.stringify({
              Channels: ['Unsupported'],
            }),
          },
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventWithoutSupportedChannels, context);

      // Assert
      expect(result.statusCode).toEqual(202);
    });

    it('should return 400 when authorizer has DeeplinkAllowList but does not contain protocol or hostname', async () => {
      // Arrange
      const eventWithoutDeeplink = {
        ...event,
        requestContext: {
          ...event.requestContext,
          authorizer: {
            Organization: 'ORG01',
            OrganisationConfig: JSON.stringify({
              DeeplinkAllowList: [
                {
                  prot: 'https:',
                },
              ],
            }),
          },
        },
      } as unknown as EventType;

      // Act
      const result = await handler(eventWithoutDeeplink, context);

      // Assert
      expect(result.statusCode).toEqual(400);
      expect(JSON.parse(result.body)).toEqual({
        Status: 400,
        HttpError: 'BadRequest',
        Errors: [
          'Authorizer did not match expected schema',
          'Invalid input → at OrganisationConfig.DeeplinkAllowList.0.',
        ],
      });
    });
  });
});
