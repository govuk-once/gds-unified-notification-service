import {
  CloudWatchLogsClient,
  CloudWatchLogsServiceException,
  CreateExportTaskCommand,
  CreateExportTaskCommandInput,
  CreateLogStreamCommand,
  PutLogEventsCommand,
  PutLogEventsCommandInput,
} from '@aws-sdk/client-cloudwatch-logs';
import { InvalidCharacterError, ParsingFailedError } from '@common/models';
import { CacheService } from '@common/services/cacheService';
import { ConfigurationService } from '@common/services/configurationService';
import { ObservabilityService } from '@common/services/observabilityService';
import { IAnalytics } from '@common/models/interfaces';
import SSMParameters from '@shared/ssmParameter';

export interface AnalyticsLog {
  EventID: string;
  EventTimestamp: string;
  OrganisationID: string;
  DepartmentID?: string;
  NotificationID: string;
  CampaignID?: string;
  EventStatus: string;
}

export class AnalyticsExportService {
  private readonly logStreamCacheKeyPrefix = `analyticsExportService/LogStream`;

  constructor(
    protected readonly observability: ObservabilityService,
    protected readonly config: ConfigurationService,
    protected readonly cache: CacheService | undefined,
    protected readonly client: CloudWatchLogsClient,
    protected readonly logGroupName: string
  ) {}

  public static async create(
    observability: ObservabilityService,
    config: ConfigurationService,
    cache: CacheService | undefined,
    client: CloudWatchLogsClient
  ) {
    return new AnalyticsExportService(
      observability,
      config,
      cache,
      client,
      await config.getParameter(SSMParameters.AnalyticsExport.LogGroup.Name)
    );
  }

  private async getLogStreamName() {
    // Create a new log stream if one doesn't exist
    const logStreamName = new Date().toISOString().split(':').shift() ?? '';

    const createStream = async (): Promise<string> => {
      try {
        const input = {
          logGroupName: this.logGroupName,
          logStreamName: logStreamName,
        };

        this.observability.logger.debug('Creating new log stream', { logStreamName });
        const command = new CreateLogStreamCommand(input);
        await this.client.send(command);
        this.observability.logger.debug('New log stream was created', { logStreamName });
      } catch (error) {
        if (error instanceof CloudWatchLogsServiceException && error.name === 'ResourceAlreadyExistsException') {
          this.observability.logger.debug('Log stream already exists', { logStreamName });
        } else {
          this.observability.logger.error('Error creating log stream', {
            error: this.observability.formatError(error),
          });
          throw error;
        }
      }

      return logStreamName;
    };

    if (!this.cache) {
      return createStream();
    }

    return await this.cache.get(`${this.logStreamCacheKeyPrefix}:${logStreamName}`, {
      factory: createStream,
      ttlSeconds: 7200,
    });
  }

  public async logAnalytics(analytics: IAnalytics) {
    this.observability.logger.info('Adding analytics to Cloudwatch log group', { analytics });
    const logStreamName = await this.getLogStreamName();
    const log = this.analyticsToCsvLog(analytics);

    // Push analytics to log group and stream
    const input: PutLogEventsCommandInput = {
      logGroupName: this.logGroupName,
      logStreamName: logStreamName,
      logEvents: [
        {
          timestamp: Date.now(),
          message: log,
        },
      ],
    };
    const command = new PutLogEventsCommand(input);

    this.observability.logger.debug('Adding analytics in csv format to log group', { LogStream: logStreamName, log });
    await this.client.send(command);
    this.observability.logger.info('Analytics was successfully added to log group', { LogStream: logStreamName });
  }

  public async logStreamToS3Bucket(timestamp: string) {
    this.observability.logger.info('Exporting log group to s3 bucket', { timestamp });

    const time = Date.parse(timestamp);
    if (Number.isNaN(Date.parse(timestamp))) {
      this.observability.logger.error('Timestamp used is not a valid datetime format.', { timestamp });
      throw new ParsingFailedError();
    }

    // Log stream for the hour before (e.g runtime 11:30 gets log stream at 10:00)
    const previousHourDate = new Date(time - 60 * 60 * 1000);

    // Determines the log stream name off the previous hour of the timestamp from event bridge
    const exportBucketName = await this.config.getParameter(SSMParameters.AnalyticsExport.Bucket.Name);
    const logStreamName = previousHourDate.toISOString().split(':').shift();

    // Export analytics from log group to s3 bucket
    const input: CreateExportTaskCommandInput = {
      taskName: `analytics-export-${logStreamName}`,
      logGroupName: this.logGroupName,
      logStreamNamePrefix: logStreamName,
      // Gives a 2 hours buffer window - however shouldn't fall outside the log stream window
      from: time - 2 * 60 * 60 * 1000,
      to: time,
      destination: exportBucketName,
      destinationPrefix: logStreamName,
    };
    const command = new CreateExportTaskCommand(input);

    this.observability.logger.debug('Started export of log stream to s3 bucket', {
      LogStream: logStreamName,
      s3Bucket: exportBucketName,
    });
    await this.client.send(command);
    this.observability.logger.info('Export of log stream to s3 bucket was successful', {
      LogStream: logStreamName,
      s3Bucket: exportBucketName,
    });
  }

  private analyticsToCsvLog(analytics: IAnalytics): string {
    this.observability.logger.debug('Converting analytics to csv format', { analytics });

    const analyticsLog: AnalyticsLog = {
      EventID: analytics.EventID,
      EventTimestamp: analytics.EventDateTime,
      OrganisationID: analytics.OrganisationID,
      DepartmentID: analytics.DepartmentID,
      NotificationID: analytics.NotificationID,
      CampaignID: analytics.CampaignID,
      EventStatus: analytics.Event,
    };

    for (const [key, value] of Object.entries(analyticsLog)) {
      if (value && ((value as string).includes(`,`) || (value as string).includes(`"`))) {
        const errorMsg = `Analytics contains invalid char , or " for csv format.`;
        this.observability.logger.warn(errorMsg, { field: key, analyticsLog });
        throw new InvalidCharacterError([errorMsg]);
      }
    }

    return [
      '',
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      ...Object.values(analyticsLog),
    ].join(',');
  }
}
