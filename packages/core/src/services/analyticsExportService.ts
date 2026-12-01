import {
  CloudWatchLogsClient,
  CreateExportTaskCommand,
  CreateExportTaskCommandInput,
} from '@aws-sdk/client-cloudwatch-logs';
import { ParsingFailedError } from '@common/models';
import { ConfigurationService } from '@common/services/configurationService';
import { ObservabilityService } from '@common/services/observabilityService';
import SSMParameters from '@shared/ssmParameter';

export class AnalyticsExportService {
  constructor(
    protected readonly observability: ObservabilityService,
    protected readonly config: ConfigurationService,
    protected readonly client: CloudWatchLogsClient,
    protected readonly logGroupName: string
  ) {}

  public static async create(
    observability: ObservabilityService,
    config: ConfigurationService,
    client: CloudWatchLogsClient
  ) {
    return new AnalyticsExportService(
      observability,
      config,
      client,
      await config.getParameter(SSMParameters.AnalyticsExport.LogGroup.Name)
    );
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
}
