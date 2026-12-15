import { FullBatchFailureError } from '@aws-lambda-powertools/batch';
import { NotFoundError, NotificationStateEnum } from '@common/models';
import { MetricsLabels } from '@common/services';
import { MetricUnit } from '@aws-lambda-powertools/metrics';
import { QueueEvent } from '@common/operations/queueOperation';
import { IAnalytics } from '@common/models/interfaces';
import { Analytics } from '@pso/handlers/sqs.analytics/handler';
import {
  iocSpies,
  mockEventContext,
  mockFailedIAnalytics,
  mockIAnalytics,
  mockQueueEvent,
  mockQueueMultiEvents,
  mockServicesExpectedBehaviour,
} from '@test/mocks';
import { Context } from 'aws-lambda';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });

vi.mock('@common/services', { spy: true });
vi.mock('@common/repositories', { spy: true });

describe('Analytics QueueHandler', async () => {
  // Initialize mock services, clients, and repositories
  const { observabilityMocks, serviceMocks } = await iocSpies();

  let instance: Analytics;
  let handler: ReturnType<typeof Analytics.prototype.handler>;

  // Test Fixtures
  let context: Context;
  let event: QueueEvent<IAnalytics>;

  const message = mockIAnalytics('eb456589-f3e2-4384-9344-853ad05147e5', NotificationStateEnum.RECEIVED);
  const failedMessage = mockFailedIAnalytics();

  beforeEach(() => {
    // Reset all mocks
    vi.clearAllMocks();

    // Test Fixtures
    context = mockEventContext('analytics');
    event = mockQueueEvent(message);

    // Mock SSM store and services responses
    mockServicesExpectedBehaviour(serviceMocks);

    instance = new Analytics(serviceMocks.configurationServiceMock, observabilityMocks, () => ({
      notificationEvents: Promise.resolve(serviceMocks.notificationEventServiceMock),
      analyticsLogService: Promise.resolve(serviceMocks.analyticsLogServiceMock),
    }));
    handler = instance.handler();
  });

  it('should have the correct operationId', () => {
    // Assert
    expect(instance.operationId).toBe('analytics');
  });

  it('should apply the analytics event to the notification', async () => {
    // Act
    await handler(event, context);

    // Assert
    expect(serviceMocks.notificationEventServiceMock.applyEvent).toHaveBeenCalledTimes(1);
    expect(serviceMocks.notificationEventServiceMock.applyEvent).toHaveBeenCalledWith(message);
  });

  it('should process valid records and handle missing values', async () => {
    // Arrange
    const missingEventBody = { ...message, Event: undefined } as unknown as IAnalytics;
    const missingEventEvent = mockQueueEvent(missingEventBody);

    // Act
    await handler(missingEventEvent, context);

    // Assert
    expect(serviceMocks.notificationEventServiceMock.applyEvent).toHaveBeenCalledWith({
      ...missingEventBody,
      Event: NotificationStateEnum.UNKNOWN,
    });
  });

  it('should export the event to cloudwatch after it has been applied', async () => {
    // Act
    const result = await handler(event, context);

    // Assert
    expect(result).toEqual({ batchItemFailures: [] });
    expect(serviceMocks.analyticsLogServiceMock.logAnalytics).toHaveBeenCalledTimes(1);
    expect(serviceMocks.analyticsLogServiceMock.logAnalytics).toHaveBeenCalledWith(message);
    expect(serviceMocks.notificationEventServiceMock.applyEvent.mock.invocationCallOrder[0]).toBeLessThan(
      serviceMocks.analyticsLogServiceMock.logAnalytics.mock.invocationCallOrder[0]
    );
  });

  it('should report a batch item failure and not export when applying the event fails', async () => {
    // Arrange
    serviceMocks.notificationEventServiceMock.applyEvent.mockRejectedValueOnce(
      new Error('TransactionCanceledException')
    );

    // Act
    const result = handler(event, context);

    // Assert
    await expect(result).rejects.toThrow(FullBatchFailureError);
    expect(serviceMocks.analyticsLogServiceMock.logAnalytics).not.toHaveBeenCalled();
  });

  it('should report a batch item failure when the notification does not exist', async () => {
    // Arrange
    serviceMocks.notificationEventServiceMock.applyEvent.mockRejectedValueOnce(new NotFoundError());
    const multiEvent = mockQueueMultiEvents([message, message]);

    // Act
    const result = await handler(multiEvent, context);

    // Assert
    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'mockMessageId_0' }] });
    expect(serviceMocks.analyticsLogServiceMock.logAnalytics).toHaveBeenCalledTimes(1);
  });

  it('should treat an already applied event as a success and export it again', async () => {
    // Arrange
    serviceMocks.notificationEventServiceMock.applyEvent.mockResolvedValueOnce(false);

    // Act
    const result = await handler(event, context);

    // Assert
    expect(result).toEqual({ batchItemFailures: [] });
    expect(serviceMocks.analyticsLogServiceMock.logAnalytics).toHaveBeenCalledTimes(1);
    expect(serviceMocks.analyticsLogServiceMock.logAnalytics).toHaveBeenCalledWith(message);
  });

  it('should log, emit a metric and report a batch item failure when the cloudwatch export fails', async () => {
    // Arrange
    serviceMocks.analyticsLogServiceMock.logAnalytics.mockRejectedValueOnce(new Error('PutLogEvents failed'));
    const multiEvent = mockQueueMultiEvents([message, message]);

    // Act
    const result = await handler(multiEvent, context);

    // Assert
    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: 'mockMessageId_0' }] });
    expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
      'Failed to export analytics event to log group',
      expect.objectContaining({ NotificationID: message.NotificationID, EventID: message.EventID })
    );
    expect(observabilityMocks.metrics.addMetric).toHaveBeenCalledWith(
      MetricsLabels.ANALYTICS_LOG_EXPORT_FAILED,
      MetricUnit.Count,
      1
    );
  });

  it('should not write the notification status to the cache', async () => {
    // Act
    await handler(event, context);

    // Assert
    expect(serviceMocks.cacheServiceMock.store).not.toHaveBeenCalled();
  });

  it('should process all valid analytics records and reject any that are invalid', async () => {
    // Arrange
    const event = mockQueueMultiEvents([message, failedMessage]);

    //  Act
    const result = await handler(event, context);

    // Assert
    expect(result).toEqual({
      batchItemFailures: [
        {
          itemIdentifier: 'mockMessageId_1',
        },
      ],
    });
    expect(serviceMocks.notificationEventServiceMock.applyEvent).toHaveBeenCalledTimes(1);
  });

  it('should throw an error for invalid records', async () => {
    // Arrange
    const failedEvent = mockQueueEvent(failedMessage);

    //  Act
    const result = handler(failedEvent, context);

    // Assert
    await expect(result).rejects.toThrow(FullBatchFailureError);
    expect(serviceMocks.notificationEventServiceMock.applyEvent).not.toHaveBeenCalled();
    expect(serviceMocks.analyticsLogServiceMock.logAnalytics).not.toHaveBeenCalled();
  });
});
