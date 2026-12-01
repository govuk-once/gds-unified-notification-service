import { ResourceAlreadyExistsException } from '@aws-sdk/client-cloudwatch-logs';
import { InvalidCharacterError, NotificationStateEnum } from '@common/models';
import { AnalyticsLogService } from '@common/services/analyticsLogService';
import SSMParameters from '@shared/ssmParameter';
import {
  iocSpies,
  mockAnalyticsLog,
  mockDefaultConfig,
  mockIAnalytics,
  mockServicesExpectedBehaviour,
} from '@test/mocks';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });
vi.mock('@aws-sdk/client-cloudwatch-logs', { spy: true });

vi.mock('@common/services/configurationService', { spy: true });
vi.mock('@common/services/smConfigurationService', { spy: true });
vi.mock('@common/services/cacheService', { spy: true });

describe('AnalyticsLogService', async () => {
  let instance: AnalyticsLogService;

  const { observabilityMocks, awsClientMocks, serviceMocks } = await iocSpies();

  let mockParameterStore = mockDefaultConfig();

  const analytics = mockIAnalytics('eb456589-f3e2-4384-9344-853ad05147e5', NotificationStateEnum.RECEIVED);
  const analyticsLog = mockAnalyticsLog(NotificationStateEnum.RECEIVED);

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useRealTimers();

    const { resetMockParameterStore } = mockServicesExpectedBehaviour(serviceMocks);
    mockParameterStore = resetMockParameterStore;

    awsClientMocks.cloudWatchLogsClientMock.send.mockResolvedValue(undefined);

    instance = await AnalyticsLogService.create(
      observabilityMocks,
      serviceMocks.configurationServiceMock,
      serviceMocks.cacheServiceMock,
      awsClientMocks.cloudWatchLogsClientMock
    );
  });

  describe('logAnalytics', () => {
    const date = new Date('2026-01-01T12:30:00.000Z');
    const logStreamName = date.toISOString().split(':').shift();

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(date);

      serviceMocks.cacheServiceMock.get.mockResolvedValueOnce(logStreamName);
    });

    it('should get log stream name from cache and push the analytic to the log group.', async () => {
      // Act
      await instance.logAnalytics(analytics);

      // Assert
      expect(awsClientMocks.cloudWatchLogsClientMock.send).toHaveBeenCalledWith(
        expect.objectContaining({
          input: {
            logGroupName: mockParameterStore[SSMParameters.AnalyticsExport.LogGroup.Name.Path],
            logStreamName: logStreamName,
            logEvents: [
              {
                timestamp: date.getTime(),
                message: [
                  '',
                  'eb456589-f3e2-4384-9344-853ad05147e5',
                  '2026-01-22T00:00:01Z',
                  'ORG01',
                  'DEP1',
                  '7351e7c8-7314-4d2b-a590-4f053c6ef80f',
                  'CAM_ID',
                  NotificationStateEnum.RECEIVED,
                ].join(','),
              },
            ],
          },
        })
      );
    });

    it('should handle optional values when converting to csv.', async () => {
      // Arrange
      const analyticsNoDepID = { ...analytics, DepartmentID: undefined };
      const mockCsvNoDepID = [
        '',
        'eb456589-f3e2-4384-9344-853ad05147e5',
        '2026-01-22T00:00:01Z',
        'ORG01',
        undefined,
        '7351e7c8-7314-4d2b-a590-4f053c6ef80f',
        'CAM_ID',
        NotificationStateEnum.RECEIVED,
      ].join(',');

      // Act
      await instance.logAnalytics(analyticsNoDepID);

      // Assert
      expect(awsClientMocks.cloudWatchLogsClientMock.send).toHaveBeenCalledWith(
        expect.objectContaining({
          input: {
            logGroupName: mockParameterStore[SSMParameters.AnalyticsExport.LogGroup.Name.Path],
            logStreamName: logStreamName,
            logEvents: [
              {
                timestamp: date.getTime(),
                message: mockCsvNoDepID,
              },
            ],
          },
        })
      );
    });

    it('should throw an error if an analytics object contain an invalid char , .', async () => {
      // Arrange
      const invalidAnalytics = { ...analytics, CampaignID: 'invalid-camp,' };
      const invalidAnalyticsLog = { ...analyticsLog, CampaignID: 'invalid-camp,' };

      // Act
      const result = instance.logAnalytics(invalidAnalytics);

      // Assert
      await expect(result).rejects.toThrow(
        new InvalidCharacterError(['Analytics contains invalid char , or " for csv format.'])
      );
      expect(observabilityMocks.logger.warn).toHaveBeenCalledWith(
        'Analytics contains invalid char , or " for csv format.',
        {
          field: 'CampaignID',
          analyticsLog: invalidAnalyticsLog,
        }
      );
    });

    it('should throw an error if an analytics object contain an invalid char " .', async () => {
      // Arrange
      const invalidAnalytics = { ...analytics, CampaignID: 'invalid-camp"' };
      const invalidAnalyticsLog = { ...analyticsLog, CampaignID: 'invalid-camp"' };

      // Act
      const result = instance.logAnalytics(invalidAnalytics);

      // Assert
      await expect(result).rejects.toThrow(
        new InvalidCharacterError(['Analytics contains invalid char , or " for csv format.'])
      );
      expect(observabilityMocks.logger.warn).toHaveBeenCalledWith(
        'Analytics contains invalid char , or " for csv format.',
        {
          field: 'CampaignID',
          analyticsLog: invalidAnalyticsLog,
        }
      );
    });
  });

  describe('logAnalytics - stream creation', () => {
    const date = new Date('2026-01-01T12:30:00.000Z');
    const logStreamName = date.toISOString().split(':').shift()!;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(date);
    });

    it('should create a new log stream and push the analytic when log stream is not cached.', async () => {
      // Arrange
      serviceMocks.cacheServiceMock.get.mockImplementationOnce(
        (_key, options) =>
          (options as { factory?: () => Promise<string> } | undefined)?.factory?.() ?? Promise.resolve(undefined)
      );

      // Act
      await instance.logAnalytics(analytics);

      // Assert
      expect(awsClientMocks.cloudWatchLogsClientMock.send).toHaveBeenCalledTimes(2);
    });

    it('should use an existing log stream if ResourceAlreadyExistsException is thrown.', async () => {
      // Arrange
      serviceMocks.cacheServiceMock.get.mockImplementationOnce(
        (_key, options) =>
          (options as { factory?: () => Promise<string> } | undefined)?.factory?.() ?? Promise.resolve(undefined)
      );
      const error = new ResourceAlreadyExistsException({ message: 'Already exists.', $metadata: {} });
      awsClientMocks.cloudWatchLogsClientMock.send.mockRejectedValueOnce(error).mockResolvedValueOnce(undefined);

      // Act
      await instance.logAnalytics(analytics);

      // Assert
      expect(observabilityMocks.logger.debug).toHaveBeenCalledWith('Log stream already exists', { logStreamName });
    });

    it('should rethrow unexpected errors that occur when creating a log stream.', async () => {
      // Arrange
      serviceMocks.cacheServiceMock.get.mockImplementationOnce(
        (_key, options) =>
          (options as { factory?: () => Promise<string> } | undefined)?.factory?.() ?? Promise.resolve(undefined)
      );
      const unexpectedError = new Error('Connection error');
      awsClientMocks.cloudWatchLogsClientMock.send.mockRejectedValueOnce(unexpectedError);

      // Act
      const result = instance.logAnalytics(analytics);

      // Assert
      await expect(result).rejects.toThrow('Connection error');
      expect(observabilityMocks.logger.error).toHaveBeenCalledWith(
        'Error creating log stream',
        expect.objectContaining({ error: expect.anything() })
      );
    });
  });
});
