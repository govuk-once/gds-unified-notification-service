import { NotFoundError, NotificationStateEnum } from '@common/models';
import { TransactionConditionFailedError } from '@common/repositories/dynamodbTransactionService';
import { NotificationEventService } from '@common/services/notificationEventService';
import { iocSpies, mockIAnalytics, mockServicesExpectedBehaviour } from '@test/mocks';
import { marshall } from '@aws-sdk/util-dynamodb';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });

vi.mock('@common/services', { spy: true });
vi.mock('@common/repositories', { spy: true });

describe('NotificationEventService', async () => {
  let instance: NotificationEventService;

  // Initialize mock services, clients, and repositories
  const { observabilityMocks, serviceMocks } = await iocSpies();
  const notifications = serviceMocks.notificationsDynamoRepositoryMock;
  const campaigns = serviceMocks.campaignsDynamoRepositoryMock;
  const transactions = serviceMocks.dynamoTransactionServiceMock;

  // Test Fixtures
  const event = mockIAnalytics('eb456589-f3e2-4384-9344-853ad05147e5', NotificationStateEnum.RECEIVED);
  const noCampaignEvent = { ...event, CampaignID: undefined };
  const eventUpdate = { TableName: 'mockNotificationsDynamoRepositoryName', Key: {}, UpdateExpression: 'event' };
  const campaignUpdate = { TableName: 'mockCampaignsDynamoRepositoryName', Key: {}, UpdateExpression: 'campaign' };

  beforeEach(() => {
    vi.clearAllMocks();

    // Mock SSM store and services responses
    mockServicesExpectedBehaviour(serviceMocks);
    notifications.buildApplyEventUpdate = vi.fn().mockReturnValue(eventUpdate);
    notifications.resolveApplyEventConditionFailure = vi.fn().mockReturnValue(false);
    campaigns.buildIncrementCampaignUpdate = vi.fn().mockReturnValue(campaignUpdate);

    instance = new NotificationEventService(observabilityMocks, notifications, campaigns, transactions);
  });

  describe('without a CampaignID', () => {
    it('should apply the event with a single write and no transaction', async () => {
      // Act
      const result = await instance.applyEvent(noCampaignEvent);

      // Assert
      expect(result).toBe(true);
      expect(notifications.applyEvent).toHaveBeenCalledWith(noCampaignEvent);
      expect(transactions.transact).not.toHaveBeenCalled();
      expect(campaigns.buildIncrementCampaignUpdate).not.toHaveBeenCalled();
    });

    it('should return false when the event has already been applied', async () => {
      // Arrange
      notifications.applyEvent.mockResolvedValueOnce(false);

      // Act
      const result = await instance.applyEvent(noCampaignEvent);

      // Assert
      expect(result).toBe(false);
    });
  });

  describe('with a CampaignID', () => {
    it('should apply the event and campaign increment in one transaction, with the event update first', async () => {
      // Act
      const result = await instance.applyEvent(event);

      // Assert
      expect(result).toBe(true);
      expect(campaigns.buildIncrementCampaignUpdate).toHaveBeenCalledWith(
        event.CampaignID,
        event.OrganisationID,
        event.DepartmentID,
        event.Event
      );
      expect(transactions.transact).toHaveBeenCalledWith([eventUpdate, campaignUpdate]);
      expect(notifications.applyEvent).not.toHaveBeenCalled();
    });

    it('should resolve a failed event update guard through the notifications repository', async () => {
      // Arrange
      const item = marshall({ NotificationID: event.NotificationID });
      transactions.transact.mockRejectedValueOnce(new TransactionConditionFailedError(0, item));

      // Act
      const result = await instance.applyEvent(event);

      // Assert
      expect(result).toBe(false);
      expect(notifications.resolveApplyEventConditionFailure).toHaveBeenCalledWith(item, event);
    });

    it('should throw NotFoundError when the notification does not exist', async () => {
      // Arrange
      transactions.transact.mockRejectedValueOnce(new TransactionConditionFailedError(0));
      notifications.resolveApplyEventConditionFailure.mockImplementationOnce(() => {
        throw new NotFoundError();
      });

      // Act
      const result = instance.applyEvent(event);

      // Assert
      await expect(result).rejects.toThrow(NotFoundError);
    });

    it.each([
      ['a failed condition on another update', new TransactionConditionFailedError(1)],
      ['any other error', new Error('TransactionConflict')],
    ])('should rethrow %s', async (_, error) => {
      // Arrange
      transactions.transact.mockRejectedValueOnce(error);

      // Act
      const result = instance.applyEvent(event);

      // Assert
      await expect(result).rejects.toThrow(error);
      expect(notifications.resolveApplyEventConditionFailure).not.toHaveBeenCalled();
    });
  });
});
