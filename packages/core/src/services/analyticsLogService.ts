import {
  CloudWatchLogsClient,
  CloudWatchLogsServiceException,
  CreateLogStreamCommand,
  PutLogEventsCommand,
  PutLogEventsCommandInput,
} from '@aws-sdk/client-cloudwatch-logs';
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

export class AnalyticsLogService {
  private readonly logStreamCacheKeyPrefix = `analyticsExportService/LogStream`;

  constructor(
    protected readonly observability: ObservabilityService,
    protected readonly cache: CacheService,
    protected readonly client: CloudWatchLogsClient,
    protected readonly logGroupName: string
  ) {}

  public static async create(
    observability: ObservabilityService,
    config: ConfigurationService,
    cache: CacheService,
    client: CloudWatchLogsClient
  ) {
    return new AnalyticsLogService(
      observability,
      cache,
      client,
      await config.getParameter(SSMParameters.AnalyticsExport.LogGroup.Name)
    );
  }

  private async getLogStreamName() {
    const logStreamName = new Date().toISOString().split(':').shift()!;

    return await this.cache.get(`${this.logStreamCacheKeyPrefix}:${logStreamName}`, {
      factory: async (): Promise<string> => {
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
      },
      ttlSeconds: 7200,
    });
  }

  public async logAnalytics(analytics: IAnalytics) {
    this.observability.logger.info('Adding analytics to Cloudwatch log group', { analytics });
    const logStreamName = await this.getLogStreamName();
    const log = this.analyticsToCsvLog(analytics);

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

    // AnalyticsLog is an interface, so Object.values cannot infer that every value is an optional string
    const values = Object.values(analyticsLog) as (string | undefined)[];
    return ['', ...values.map((value) => this.escapeCsvValue(value))].join(',');
  }

  // Quotes a value containing a separator, quote or line break and doubles any quotes in it (RFC 4180), so the value
  // cannot break the row. Other values are written as they are
  private escapeCsvValue(value?: string): string {
    if (value === undefined) {
      return '';
    }
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }
}
