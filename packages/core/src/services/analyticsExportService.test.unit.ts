import { ParsingFailedError } from '@common/models';
import { AnalyticsExportService } from '@common/services/analyticsExportService';
import SSMParameters from '@shared/ssmParameter';
import { iocSpies, mockDefaultConfig, mockServicesExpectedBehaviour } from '@test/mocks';

vi.mock('@aws-lambda-powertools/logger', { spy: true });
vi.mock('@aws-lambda-powertools/metrics', { spy: true });
vi.mock('@aws-lambda-powertools/tracer', { spy: true });
vi.mock('@aws-sdk/client-cloudwatch-logs', { spy: true });

vi.mock('@common/services/configurationService', { spy: true });
vi.mock('@common/services/smConfigurationService', { spy: true });

describe('AnalyticsExportService', async () => {
  let instance: AnalyticsExportService;

  const { observabilityMocks, awsClientMocks, serviceMocks } = await iocSpies();

  let mockParameterStore = mockDefaultConfig();

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useRealTimers();

    const { resetMockParameterStore } = mockServicesExpectedBehaviour(serviceMocks);
    mockParameterStore = resetMockParameterStore;

    awsClientMocks.cloudWatchLogsClientMock.send.mockResolvedValue(undefined);

    instance = await AnalyticsExportService.create(
      observabilityMocks,
      serviceMocks.configurationServiceMock,
      awsClientMocks.cloudWatchLogsClientMock
    );
  });

  describe('logStreamToS3Bucket', () => {
    it('should export the log stream from cloudwatch using the previous hours log group to s3.', async () => {
      // Arrange
      vi.useFakeTimers();
      const date = new Date('2026-01-01T12:30:00Z');
      vi.setSystemTime(date);
      const logStreamName = '2026-01-01T11';
      const fromTime = new Date('2026-01-01T10:30:00Z');
      const toTime = new Date('2026-01-01T12:30:00Z');

      // Act
      await instance.logStreamToS3Bucket(date.toISOString());

      // Assert
      expect(awsClientMocks.cloudWatchLogsClientMock.send).toHaveBeenCalledWith(
        expect.objectContaining({
          input: {
            taskName: `analytics-export-${logStreamName}`,
            logGroupName: mockParameterStore[SSMParameters.AnalyticsExport.LogGroup.Name.Path],
            logStreamNamePrefix: logStreamName,
            from: fromTime.getTime(),
            to: toTime.getTime(),
            destination: mockParameterStore[SSMParameters.AnalyticsExport.Bucket.Name.Path],
            destinationPrefix: logStreamName,
          },
        })
      );
    });

    it('should export the log stream from cloudwatch using the previous hours log when it occurs across midnight.', async () => {
      // Arrange
      vi.useFakeTimers();
      const date = new Date('2026-01-01T00:30:00Z');
      vi.setSystemTime(date);
      const logStreamName = '2025-12-31T23';
      const fromTime = new Date('2025-12-31T22:30:00Z');
      const toTime = new Date('2026-01-01T00:30:00Z');

      // Act
      await instance.logStreamToS3Bucket(date.toISOString());

      // Assert
      expect(awsClientMocks.cloudWatchLogsClientMock.send).toHaveBeenCalledWith(
        expect.objectContaining({
          input: {
            taskName: `analytics-export-${logStreamName}`,
            logGroupName: mockParameterStore[SSMParameters.AnalyticsExport.LogGroup.Name.Path],
            logStreamNamePrefix: logStreamName,
            from: fromTime.getTime(),
            to: toTime.getTime(),
            destination: mockParameterStore[SSMParameters.AnalyticsExport.Bucket.Name.Path],
            destinationPrefix: logStreamName,
          },
        })
      );
    });

    it('should throw an error if called with a string that is not a timestamp.', async () => {
      // Act
      const result = instance.logStreamToS3Bucket('time');

      // Assert
      await expect(result).rejects.toThrow(ParsingFailedError);
    });
  });
});
