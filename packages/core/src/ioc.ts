import { search } from '@aws-lambda-powertools/jmespath';
import { Logger } from '@aws-lambda-powertools/logger';
import { Metrics } from '@aws-lambda-powertools/metrics';
import { Tracer } from '@aws-lambda-powertools/tracer';
import { CloudWatchLogsClient } from '@aws-sdk/client-cloudwatch-logs';
import { DynamoDB } from '@aws-sdk/client-dynamodb';
import { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { SQSClient } from '@aws-sdk/client-sqs';
import { SSMClient } from '@aws-sdk/client-ssm';
import { ServiceMisconfigurationError } from '@common/models/Errors/InternalServerError';
import {
  CampaignsDynamoRepository,
  DynamoTransactionService,
  GroupStoreDynamoRepository,
  MTLSRevocationDynamoRepository,
  NotificationsDynamoRepository,
  OrganisationsDynamoRepository,
} from '@common/repositories';
import {
  AnalyticsExportService,
  AnalyticsLogService,
  AnalyticsQueueService,
  AnalyticsService,
  CacheService,
  CircuitBreakerService,
  ConfigurationService,
  ContentValidationService,
  DispatchQueueService,
  KnownMetrics,
  NotificationEventService,
  NotificationService,
  ObservabilityService,
  ProcessingQueueService,
  ProcessingService,
  SMConfigurationService,
} from '@common/services';
import { GroupProcessingQueueService } from '@common/services/groupProcessingQueueService';
import { ValidationService } from '@common/services/validationService';
import { InMemoryTTLCache } from '@common/utils';
import SSMParameters from '@shared/ssmParameter';

export enum Mode {
  SINGLETON,
  TIMEBOUND_SINGLETON,
  NEW_INSTANCE,
  CONTEXT,
}
const serviceCacheTTL = new InMemoryTTLCache<string, object>(60000);
const serviceCache = {} as Record<string, object>;
export const ioc = <Instance>(key: string, mode: Mode, fn: () => Instance) => {
  return () => {
    // Create a single instance and always re-use it on subsequent requests
    if (mode == Mode.SINGLETON) {
      serviceCache[key] ??= fn() as object;
      return serviceCache[key] as Instance;
    }
    // Timebound singleton - same behaviour as singleton, however after TTL expires, subsequent requests trigger recreation
    // This is quite useful for config dependent classes as it allows config to be updates without constant refreshing
    if (mode == Mode.TIMEBOUND_SINGLETON) {
      if (!serviceCacheTTL.has(key)) {
        serviceCacheTTL.set(key, fn() as object);
      }
      return serviceCacheTTL.get(key) as Instance;
    }
    // New instance
    if (mode == Mode.NEW_INSTANCE) {
      return fn();
    }

    throw new ServiceMisconfigurationError(['Failed to resolve IOC, unexpected mode']);
  };
};

// Observability
export const iocGetLogger = ioc(
  'Logger',
  Mode.SINGLETON,
  () =>
    new Logger({
      serviceName: process.env.SERVICE_NAME ?? 'undefined',
      logLevel: (process.env.LOG_LEVEL ?? 'INFO') as
        undefined | 'TRACE' | 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'SILENT' | 'CRITICAL',
      correlationIdSearchFn: (expression: string, data: unknown) =>
        search(expression, data as Parameters<typeof search>[1]),
      // Prevent accidental logging of message contents
      jsonReplacerFn: (key, value) => {
        if (
          [
            'NotificationTitle',
            'NotificationBody',
            'MessageTitle',
            'MessageBody',
            'clientCertPem',
            `x-amz-security-token`,
            `app_id`,
            `Authorization`,
            `x-api-key`,
            `apiKey`,
            'CloudFront-Viewer-Cert-PEM',
            `x-origin-header`,
          ].includes(key)
        ) {
          return `******`;
        }
        return value;
      },
    })
);
export const iocGetTracer = ioc('Tracer', Mode.SINGLETON, () => new Tracer());
export const iocGetMetrics = ioc(
  'Metrics',
  Mode.SINGLETON,
  () =>
    new Metrics({
      namespace: process.env.NAMESPACE_NAME ?? 'undefined',
      serviceName: process.env.SERVICE_NAME ?? 'undefined',
      defaultDimensions: {
        environment: process.env.PREFIX ?? 'undefined',
      },
    })
);
export const iocGetObservabilityService = ioc(
  'ObservabilityService',
  Mode.SINGLETON,
  () => new ObservabilityService(iocGetLogger(), iocGetMetrics() as KnownMetrics, iocGetTracer())
);

// AWS Clients
export const iocGetCloudWatchLogsClient = ioc('CloudWatchLogsClient', Mode.SINGLETON, () => new CloudWatchLogsClient());
export const iocGetDynamoClient = ioc('DynamoClient', Mode.SINGLETON, () => new DynamoDB());
export const iocGetSecretManagerClient = ioc('SecretManagerClient', Mode.SINGLETON, () => new SecretsManagerClient());
export const iocGetSQSClient = ioc('SQSClient', Mode.SINGLETON, () => new SQSClient());
export const iocGetSSMClient = ioc('SSMClient', Mode.SINGLETON, () => new SSMClient());

// Services - Config & Cache
export const iocGetConfigurationService = ioc(
  'ConfigurationService',
  Mode.SINGLETON,
  () => new ConfigurationService(iocGetSSMClient(), iocGetObservabilityService())
);

export const iocGetSMConfigurationService = ioc(
  'SMConfigurationService',
  Mode.SINGLETON,
  () => new SMConfigurationService(iocGetSecretManagerClient(), iocGetObservabilityService())
);

export const iocGetCacheService = ioc('CacheService', Mode.TIMEBOUND_SINGLETON, async () =>
  new CacheService(iocGetConfigurationService(), iocGetObservabilityService()).connect()
);

// Services - Queue dispatches
export const iocGetProcessingQueueService = ioc(
  'ProcessingQueueService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await ProcessingQueueService.create(iocGetConfigurationService(), iocGetObservabilityService(), iocGetSQSClient())
);

export const iocGetGroupProcessingQueueService = ioc(
  'GroupProcessingQueueService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await GroupProcessingQueueService.create(
      iocGetConfigurationService(),
      iocGetObservabilityService(),
      iocGetSQSClient()
    )
);

export const iocGetDispatchQueueService = ioc(
  'DispatchQueueService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await DispatchQueueService.create(iocGetConfigurationService(), iocGetObservabilityService(), iocGetSQSClient())
);
export const iocGetAnalyticsQueueService = ioc(
  'AnalyticsQueueService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await AnalyticsQueueService.create(iocGetConfigurationService(), iocGetObservabilityService(), iocGetSQSClient())
);

// Services - DynamoDB
export const iocGetNotificationDynamoRepository = ioc(
  'NotificationsDynamoRepository',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await NotificationsDynamoRepository.create(
      iocGetConfigurationService(),
      iocGetObservabilityService(),
      iocGetDynamoClient()
    )
);

export const iocGetMTLSRevocationDynamoRepository = ioc(
  'MTLSRevocationDynamoRepository',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await MTLSRevocationDynamoRepository.create(
      iocGetConfigurationService(),
      iocGetObservabilityService(),
      iocGetDynamoClient()
    )
);

export const iocGetCampaignsDynamoRepository = ioc(
  'CampaignsDynamoRepository',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await CampaignsDynamoRepository.create(
      iocGetConfigurationService(),
      iocGetObservabilityService(),
      iocGetDynamoClient()
    )
);

export const iocGetOrganisationsDynamoRepository = ioc(
  'OrganisationsDynamoRepository',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await OrganisationsDynamoRepository.create(
      iocGetConfigurationService(),
      iocGetObservabilityService(),
      iocGetDynamoClient()
    )
);

export const iocGetGroupStoreDynamoRepository = ioc(
  'GroupStoreDynamoRepository',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await GroupStoreDynamoRepository.create(
      iocGetConfigurationService(),
      iocGetObservabilityService(),
      iocGetDynamoClient()
    )
);

export const iocGetDynamoTransactionService = ioc(
  'DynamoTransactionService',
  Mode.SINGLETON,
  () => new DynamoTransactionService(iocGetObservabilityService(), iocGetDynamoClient())
);

// Services - Notification events
export const iocGetNotificationEventService = ioc(
  'NotificationEventService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    new NotificationEventService(
      iocGetObservabilityService(),
      await iocGetNotificationDynamoRepository(),
      await iocGetCampaignsDynamoRepository(),
      iocGetDynamoTransactionService()
    )
);

// Services - API Integrations
export const iocGetNotificationService = ioc('NotificationService', Mode.TIMEBOUND_SINGLETON, async () =>
  NotificationService.create(iocGetObservabilityService(), iocGetConfigurationService(), iocGetSMConfigurationService())
);

export const iocGetProcessingService = ioc('ProcessingService', Mode.TIMEBOUND_SINGLETON, () =>
  ProcessingService.create(iocGetObservabilityService(), iocGetConfigurationService(), iocGetSMConfigurationService())
);

// Services - Analytics wrappers
export const iocGetAnalyticsQueue = ioc(
  'AnalyticsQueueService',
  Mode.SINGLETON,
  async () =>
    await AnalyticsQueueService.create(iocGetConfigurationService(), iocGetObservabilityService(), iocGetSQSClient())
);

export const iocGetAnalyticsExportService = ioc(
  'AnalyticsExportService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await AnalyticsExportService.create(
      iocGetObservabilityService(),
      iocGetConfigurationService(),
      iocGetCloudWatchLogsClient()
    )
);

export const iocGetAnalyticsLogService = ioc(
  'AnalyticsLogService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await AnalyticsLogService.create(
      iocGetObservabilityService(),
      iocGetConfigurationService(),
      await iocGetCacheService(),
      iocGetCloudWatchLogsClient()
    )
);

export const iocGetAnalyticsService = ioc(
  'AnalyticsService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    new AnalyticsService(await iocGetCacheService(), iocGetObservabilityService(), await iocGetAnalyticsQueue())
);

// Services - Circuit Breaker (one instance per platform)
export const iocGetCircuitBreakerService = (platform: string): Promise<CircuitBreakerService> =>
  ioc(
    `CircuitBreakerService:${platform}`,
    Mode.TIMEBOUND_SINGLETON,
    async () =>
      new CircuitBreakerService(
        iocGetObservabilityService(),
        iocGetConfigurationService(),
        await iocGetCacheService(),
        platform
      )
  )();

// Services - Other
export const iocGetContentValidationService = ioc(
  'ContentValidationService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    new ContentValidationService(
      iocGetObservabilityService(),
      iocGetConfigurationService(),
      (await iocGetConfigurationService().getParameter(SSMParameters.Content.Allowed.Protocols)).split(','),
      (await iocGetConfigurationService().getParameter(SSMParameters.Content.Allowed.UrlHostnames)).split(',')
    )
);

export const iocGetValidationService = ioc(
  'ValidationService',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    new ValidationService(await iocGetContentValidationService(), await iocGetConfigurationService().getFeatureFlags())
);

// Utility FN simplifying integration of dependencies which depend on config within handler
export const initializeDependencies = async <ClassInstance extends object, ClassProperty extends keyof ClassInstance>(
  target: ClassInstance,
  dependencies?: (() => { [key in ClassProperty]?: Promise<(typeof target)[key]> })[]
) => {
  // No dependencies supplied
  if (dependencies == undefined) {
    return target;
  }
  for (const dependency of dependencies) {
    for (const [property, promise] of Object.entries(dependency()) as [
      keyof ClassInstance,
      Promise<ClassInstance[keyof ClassInstance]>,
    ][]) {
      target[property] = await promise;
    }
  }
  return target;
};

export type HandlerDependencies<ClassInstance extends object> = {
  [key in keyof ClassInstance]?: Promise<ClassInstance[key]>;
};
