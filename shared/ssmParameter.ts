export type SSMParameterType = 'boolean' | 'string' | 'numeric' | 'enum' | 'json';

export interface ParameterConfig<T extends SSMParameterType = SSMParameterType> {
  Path: string;
  Type: T;
  Default?: string;
}

type ParameterTree = {
  readonly [key: string]: ParameterConfig | ParameterTree;
};

const staticParam = <T extends SSMParameterType>(Path: string, Type: T, Default: string): ParameterConfig<T> => ({
  Path,
  Type,
  Default,
});
const infraParam = <T extends SSMParameterType>(Path: string, Type: T): ParameterConfig<T> => ({ Path, Type });

const SSMParameters = {
  Config: {
    Common: {
      Enabled: staticParam('config/common/enabled', 'boolean', 'true'),
      Cache: {
        Host: infraParam('config/common/cache/host', 'string'),
        Name: infraParam('config/common/cache/name', 'string'),
        User: infraParam('config/common/cache/user', 'string'),
        NotificationsProviderRateLimitPerMinute: staticParam(
          'config/common/cache/notificationsProviderRateLimitPerMinute',
          'numeric',
          '100'
        ),
      },
    },
    Validation: {
      Enabled: staticParam('config/validation/enabled', 'boolean', 'true'),
    },
    Processing: {
      Enabled: staticParam('config/processing/enabled', 'boolean', 'true'),
      Adapter: staticParam('config/processing/adapter', 'enum', 'VOID'),
    },
    GroupProcessingWorker: {
      Enabled: staticParam('config/groupProcessingWorker/enabled', 'boolean', 'true'),
    },
    Dispatch: {
      Enabled: staticParam('config/dispatch/enabled', 'boolean', 'true'),
      Adapter: staticParam('config/dispatch/adapter', 'enum', 'VOID'),
      OneSignal: {
        AppId: staticParam('config/dispatch/onesignal/appId', 'string', 'placeholder'),
      },
      CircuitBreaker: {
        Threshold: staticParam('config/dispatch/circuitBreaker/threshold', 'numeric', '100'),
        WindowDuration: staticParam('config/dispatch/circuitBreaker/windowDuration', 'numeric', '60'),
        HalfOpenAfter: staticParam('config/dispatch/circuitBreaker/halfOpenAfter', 'numeric', '30'),
        RateLimitWhenOpen: staticParam('config/dispatch/circuitBreaker/rateLimitWhenOpen', 'numeric', '100'),
      },
    },
    FeatureFlags: {
      MessageRetention: staticParam('config/featureFlag/messageRetention', 'boolean', 'false'),
      AdditionalIdempotencyCheck: staticParam('config/featureFlag/additionalIdempotencyCheck', 'boolean', 'false'),
    },
    UDP: {
      SM: staticParam('udp/config/sm', 'string', 'null'),
      KMS: staticParam('udp/config/kms', 'string', 'null'),
      Role: staticParam('udp/config/role', 'string', 'null'),
    },
  },
  Api: {
    Flex: {
      ApiKey: staticParam('api/flex/apiKey', 'string', 'mockApiKey'),
    },
  },
  Alerts: {
    Slack: {
      WorkspaceId: staticParam('alerts/slack/workspaceId', 'string', 'null'),
      ChannelId: staticParam('alerts/slack/channelId', 'string', 'null'),
      ReleaseChannelId: staticParam('alerts/slack/releaseChannelId', 'string', 'null'),
    },
  },
  Content: {
    Allowed: {
      Protocols: staticParam('content/allowed/protocols', 'string', 'govuk:,https:'),
      UrlHostnames: staticParam('content/allowed/urlHostnames', 'string', '*.gov.uk'),
    },
  },
  Notification: {
    DeeplinkTemplate: staticParam(
      'notification/deeplinkTemplate',
      'string',
      'govuk://app.gov.uk/notificationcentre/detail?id={id}'
    ),
  },
  Group: {
    Dispatch: {
      ChunkSize: staticParam('group/dispatch/chunkSize', 'numeric', '1000'),
    },
  },
  Certificate: {
    Consumers: staticParam('certificate/consumers', 'string', '{}'),
  },
  Flex: {
    Account: staticParam('flex/account', 'string', 'null'),
    Vpce: staticParam('flex/vpce', 'string', 'null'),
    Evo: {
      Consumers: staticParam('flex-evo/consumers', 'string', '[]'),
    },
  },
  Portal: {
    Cognito: {
      UserPoolId: infraParam('portal/cognito/userPoolId', 'string'),
      UserPoolClientId: infraParam('portal/cognito/userPoolClientId', 'string'),
      Domain: infraParam('portal/cognito/domain', 'string'),
      SignInUrl: infraParam('portal/cognito/signInUrl', 'string'),
    },
    Frontend: {
      BucketName: infraParam('portal/frontend/bucketName', 'string'),
    },
    CloudFront: {
      DistributionId: infraParam('portal/cloudfront/distributionId', 'string'),
    },
    Admin: {
      UsersTable: {
        Attributes: infraParam('portal/admin/users/table/attributes', 'json'),
      },
      RoleAssignmentsTable: {
        Attributes: infraParam('portal/admin/role-assignments/table/attributes', 'json'),
      },
    },
  },
  AnalyticsExport: {
    LogGroup: {
      Name: infraParam('analytics/export/loggroup/name', 'string'),
    },
    Bucket: {
      Name: infraParam('analytics/export/bucket/name', 'string'),
    },
  },
  Queue: {
    Analytics: { Url: infraParam('queue/analytics/url', 'string') },
    Dispatch: { Url: infraParam('queue/dispatch/url', 'string') },
    GroupProcessing: { Url: infraParam('queue/groupprocessing/url', 'string') },
    Incoming: { Url: infraParam('queue/incoming/url', 'string') },
    Processing: { Url: infraParam('queue/processing/url', 'string') },
  },
  Table: {
    Message: { Attributes: infraParam('table/message/attributes', 'json') },
    MTLSRevocation: { Attributes: infraParam('table/mtls/attributes', 'json') },
    Campaigns: { Attributes: infraParam('table/campaigns/attributes', 'json') },
    Organisations: { Attributes: infraParam('table/organisations/attributes', 'json') },
    GroupStore: { Attributes: infraParam('table/groupstore/attributes', 'json') },
  },
} as const satisfies ParameterTree;

export default SSMParameters;

export function getParametersConfig<T>(obj: T): ParameterConfig[] {
  if (typeof obj !== 'object' || obj === null) {
    return [];
  }

  if ('Path' in obj && 'Type' in obj && 'Default' in obj) {
    return [obj as ParameterConfig];
  }

  return Object.values(obj).flatMap((value) => getParametersConfig(value));
}
