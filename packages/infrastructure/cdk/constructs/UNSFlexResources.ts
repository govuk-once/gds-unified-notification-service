import { filters } from '@common/utils/array';
import { EnvVars } from '@infra/cdk/config';
import { UNSAPIGatewayGateway } from '@infra/cdk/constructs/bases/UNSApiGatewayConstruct';
import { UNSKMSConstruct } from '@infra/cdk/constructs/bases/UNSKMSConstruct';
import { UNSLambdaConstruct } from '@infra/cdk/constructs/bases/UNSLambdaConstruct';
import { UNSCommon } from '@infra/cdk/constructs/UNSCommon';
import { UNSOrganisationsCommon } from '@infra/cdk/constructs/UNSOrganisations';
import { applyExposureTag } from '@infra/cdk/utils/applyExposureTag';
import { Dashboard } from 'aws-cdk-lib/aws-cloudwatch';
import { AccountPrincipal, Effect, Policy, PolicyStatement, Role } from 'aws-cdk-lib/aws-iam';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { StandardServiceDashboardFactory } from 'once-platform-constructs';

export class UNSFlexResource extends Construct {
  public readonly serviceName = 'flex';
  public readonly publicGateway?: UNSAPIGatewayGateway;
  public readonly gateway: UNSAPIGatewayGateway;

  public readonly lambdas: {
    http: {
      getNotifications: UNSLambdaConstruct;
      getNotificationById: UNSLambdaConstruct;
      patchNotification: UNSLambdaConstruct;
      deleteNotification: UNSLambdaConstruct;
      getGroups: UNSLambdaConstruct;
      modifyGroups: UNSLambdaConstruct;
    };
  };

  public readonly dashboards: {
    service: Dashboard;
  };

  constructor(
    scope: Construct,
    config: EnvVars,
    props: {
      refs: UNSCommon;
      orgs: UNSOrganisationsCommon;
    }
  ) {
    super(scope, 'flex');

    const { refs, orgs } = props;

    //// =====================================================
    // Lambdas
    //// =====================================================

    // Helper definitions
    const serviceName = 'flex';
    const baseHTTP = UNSLambdaConstruct.baseHTTPFactory(serviceName, refs.codeSigning);
    const basePrivateVPC = {
      ref: refs.vpc.vpc,
      securityGroups: [refs.vpc.securityGroups.privateEgress],
      subnets: refs.vpc.vpc.privateSubnets,
    };

    // /notifications
    const getNotifications = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`getNotifications`),
      environment: {},
      resources: {
        kms: refs.kms,
        vpc: basePrivateVPC,
      },
      iam: {
        ssmNamespaces: [config.namespace],
        dynamodb: {
          messages: refs.dynamodb.messages.permissions.readOnly,
          organisations: orgs.organisationsTable.permissions.readOnly,
        },
        elasticache: refs.elasticache.arns,
      },
    });

    // GET /notifications/{notificationID}
    const getNotificationById = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`getNotificationById`),
      environment: {},
      resources: {
        kms: refs.kms,
        vpc: basePrivateVPC,
      },
      iam: {
        ssmNamespaces: [config.namespace],
        dynamodb: {
          messages: refs.dynamodb.messages.permissions.readOnlyById,
          organisations: orgs.organisationsTable.permissions.readOnly,
        },
        elasticache: refs.elasticache.arns,
      },
    });

    // PATCH /notifications/{notificationID}/status
    const patchNotification = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`patchNotification`),
      environment: {},
      resources: {
        kms: refs.kms,
        vpc: basePrivateVPC,
      },
      iam: {
        ssmNamespaces: [config.namespace],
        sqsSend: [refs.queues.analytics.queue.queueArn],
        dynamodb: {
          messages: refs.dynamodb.messages.permissions.readOnlyById,
        },
        elasticache: refs.elasticache.arns,
      },
    });

    // DELETE /notifications/{notificationID}
    const deleteNotification = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`deleteNotification`),
      environment: {},
      resources: {
        kms: refs.kms,
        vpc: basePrivateVPC,
      },
      iam: {
        ssmNamespaces: [config.namespace],
        sqsSend: [refs.queues.analytics.queue.queueArn],
        dynamodb: {
          messages: refs.dynamodb.messages.permissions.readOnlyById,
        },
        elasticache: refs.elasticache.arns,
      },
    });

    // GET /v1/groups
    const getGroups = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`getGroups`),
      environment: {},
      resources: {
        kms: refs.kms,
      },
      iam: {
        ssmNamespaces: [config.namespace],
        sqsSend: [],
        dynamodb: {
          groupstore: refs.dynamodb.groupStore.permissions.readAndWrite,
        },
      },
    });

    // POST /v1/groups
    const modifyGroups = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`modifyGroups`),
      environment: {},
      resources: {
        kms: refs.kms,
      },
      iam: {
        ssmNamespaces: [config.namespace],
        sqsSend: [],
        dynamodb: {
          groupstore: refs.dynamodb.groupStore.permissions.readAndWrite,
        },
      },
    });

    this.lambdas = {
      http: {
        getNotifications,
        getNotificationById,
        patchNotification,
        deleteNotification,
        getGroups,
        modifyGroups,
      },
    };

    // Flex HTTP Lambdas are only accessible via private api gateways / vpce's
    Object.values(this.lambdas.http).forEach((lambda) => applyExposureTag(lambda, 'Internal'));

    //// =====================================================
    // API Gateway
    //// =====================================================

    if (config.enableFlexPublicGateway) {
      // This API Gateway is only available in dev & sandbox environments
      this.publicGateway = new UNSAPIGatewayGateway(this, config, {
        name: [`flex`],
        description: `API Gateway for flex (Dev testing only)`,
        domain: 'flex',
        resources: {
          kms: refs.kms,
        },
        type: 'PUBLIC',
        usagePlanDefaults: {
          quota: {
            limit: 100000,
          },
          throttle: {
            rateLimit: 100,
            burstLimit: 200,
          },
        },
        usagePlans: {
          e2e: {},
        },
      });
      applyExposureTag(this.publicGateway, 'Perimeter');
      applyExposureTag(this.publicGateway.waf, 'Perimeter');
    }

    this.gateway = new UNSAPIGatewayGateway(this, config, {
      name: [`flex-private`],
      description: `API Gateway for flex (Private)`,
      resources: {
        kms: refs.kms,
      },
      type: `PRIVATE`,
      iam:
        config.ssm.flex.account !== null && config.ssm.flex.vpce && config.ssm.flex.vpce.length > 0
          ? {
              allowOnlyFromKnownSources: {
                crossAccount: true as const,
                awsAccountID: config.ssm.flex.account,
                vpceIDs: [
                  ...config.ssm.flex.vpce,
                  ...(config.featureFlag.flexEvo ? (config.ssm.flexEvo.vpce ?? []) : []),
                  refs.vpc.interfaceEndpoints.Apigateway.vpcEndpointId,
                ],
                vpceEndpoints: [refs.vpc.interfaceEndpoints.Apigateway],
              },
            }
          : config.isEphemeral
            ? {
                allowOnlyFromKnownSources: {
                  vpceIDs: [refs.vpc.interfaceEndpoints.Apigateway.vpcEndpointId],
                  vpceEndpoints: [refs.vpc.interfaceEndpoints.Apigateway],
                },
              }
            : {},
      usagePlanDefaults: {
        quota: {
          limit: 100000,
        },
        throttle: {
          rateLimit: 100,
          burstLimit: 200,
        },
      },
      usagePlans: {
        flex: {},
      },
    });
    applyExposureTag(this.gateway, 'Isolated');
    applyExposureTag(this.gateway.waf, 'Internal');

    for (const gateway of [this.publicGateway, this.gateway].filter(filters.isDefined)) {
      gateway
        .GET('getNotifications', '/notifications', this.lambdas.http.getNotifications.integration)
        .GET(
          'getNotificationById',
          '/notifications/{notificationID}',
          this.lambdas.http.getNotificationById.integration
        )
        .PATCH(
          'patchNotification',
          '/notifications/{notificationID}/status',
          this.lambdas.http.patchNotification.integration
        )
        .DELETE(
          'deleteNotification',
          '/notifications/{notificationID}',
          this.lambdas.http.deleteNotification.integration
        );
      gateway.GET(`getGroups`, `/v1/groups`, this.lambdas.http.getGroups.integration);
      gateway.POST(`modify`, `/v1/groups`, this.lambdas.http.modifyGroups.integration);
    }

    //// =====================================================
    // Xray Dashboards
    //// =====================================================

    this.dashboards = {
      service: new StandardServiceDashboardFactory(
        this,
        `flex`,
        undefined,
        undefined,
        config.utils.namingProvider()
      ).createDashboard(`flex-service`, {
        lambdas: Object.values(this.lambdas.http)
          .filter(filters.isDefined)
          .map((x) => x.fn),
        name: config.utils.namingHelper(`flex-service`),
        restApis: [this.gateway.restApi, this.publicGateway?.restApi].filter(filters.isDefined),
        tables: [refs.dynamodb.campaigns.table, refs.dynamodb.messages.table],
      }),
    };

    //// =====================================================
    // Consumer configuration
    //// =====================================================

    const flexConsumerKMS = new UNSKMSConstruct(this, config, {
      name: ['kms', 'flex', 'consumer'],
      policies: {
        root: true,
        lambdas: true,
        cloudwatch: true,
      },
    });
    const flexConsumerSecret = !config.isEphemeral
      ? new Secret(this, config.utils.namingHelper('flex', 'consumer-secret'), {
          secretName: `${config.prefix}/flex/consumer`,
          description: 'Consumer secret for the UNS Service gateway within Flex',
          encryptionKey: flexConsumerKMS.key,
        })
      : undefined;
    if (config.ssm.flex.account !== null) {
      flexConsumerKMS.key.addToResourcePolicy(
        new PolicyStatement({
          sid: 'AllowExternalAccountToDecrypt',
          effect: Effect.ALLOW,
          principals: [new AccountPrincipal(config.ssm.flex.account)],
          actions: ['kms:Decrypt', 'kms:DescribeKey'],
          resources: ['*'],
        })
      );
      if (flexConsumerSecret) {
        flexConsumerSecret.addToResourcePolicy(
          new PolicyStatement({
            sid: 'AllowExternalAccountToReadSecret',
            effect: Effect.ALLOW,
            principals: [new AccountPrincipal(config.ssm.flex.account)],
            actions: ['secretsmanager:GetSecretValue', 'secretsmanager:DescribeSecret'],
            resources: ['*'],
          })
        );
      }
    }

    // Additional flex evo resources - dev only
    if (config.featureFlag.flexEvo && config.ssm.flexEvo.account !== null) {
      const evoInvokerRole = new Role(
        this,
        config.utils.namingHelper(`iamr-api-gateway`, `flex-private`, `private-invoker-evo`),
        {
          roleName: config.utils.namingHelper(`iamr-api-gateway`, `flex-private`, `private-invoker-evo`),
          assumedBy: new AccountPrincipal(config.ssm.flexEvo.account),
        }
      );
      evoInvokerRole.node.addDependency(this.gateway.restApi);
      evoInvokerRole.attachInlinePolicy(
        new Policy(this, config.utils.namingHelper(`iamr`, `flex-private`, `gateway-invoker-evo`), {
          statements: [
            new PolicyStatement({
              actions: ['execute-api:Invoke'],
              resources: [this.gateway.restApi.arnForExecuteApi()],
            }),
          ],
        })
      );

      flexConsumerKMS.key.addToResourcePolicy(
        new PolicyStatement({
          sid: 'AllowEvoExternalAccountToDecrypt',
          effect: Effect.ALLOW,
          principals: [new AccountPrincipal(config.ssm.flexEvo.account)],
          actions: ['kms:Decrypt', 'kms:DescribeKey'],
          resources: ['*'],
        })
      );
      if (flexConsumerSecret) {
        flexConsumerSecret.addToResourcePolicy(
          new PolicyStatement({
            sid: 'AllowEvoExternalAccountToReadSecret',
            effect: Effect.ALLOW,
            principals: [new AccountPrincipal(config.ssm.flexEvo.account)],
            actions: ['secretsmanager:GetSecretValue', 'secretsmanager:DescribeSecret'],
            resources: ['*'],
          })
        );
      }
    }
  }
}
