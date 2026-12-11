import { Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { LambdaIntegration } from 'aws-cdk-lib/aws-apigateway';
import { ISecurityGroup, ISubnet, IVpc } from 'aws-cdk-lib/aws-ec2';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { ManagedPolicy, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { IKey } from 'aws-cdk-lib/aws-kms';
import { Alias, Code, CodeSigningConfig, Runtime, Tracing } from 'aws-cdk-lib/aws-lambda';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';

import { EnvVars } from '@infra/cdk/config';
import { applyCheckovSkips } from '@infra/cdk/utils/applyCheckovSkip';

export interface UNSLambdaConstructProps {
  readonly serviceName: string;
  readonly name: string[];
  readonly bundlePath: string;
  readonly signingConfig: CodeSigningConfig;
  readonly environment: Record<string, string>;
  readonly runtime?: Runtime;
  readonly memory?: number;
  readonly timeoutSeconds?: number;
  readonly resources: {
    readonly kms: IKey;
    readonly vpc?: {
      readonly ref: IVpc;
      readonly securityGroups: ISecurityGroup[];
      readonly subnets: ISubnet[];
    };
    readonly dlq?: Queue;
  };
  readonly triggers?: {
    readonly queues?: Queue[];
    readonly queueBatchSize?: number;
    readonly schedule?: Schedule[];
  };
  readonly iam?: {
    readonly assumableRolesArns?: string[];
    readonly sqsSend?: string[];
    readonly ssmNamespaces?: string[];
    readonly sm?: string[];
    readonly kms?: string[];
    readonly dynamodb?: Record<string, { arn: string; scan: boolean; read: boolean; write: boolean }>;
    readonly elasticache?: string[];
    readonly cloudwatch?: string[];
    readonly cloudwatchExport?: string[];
    readonly s3?: string[];
  };
}

export class UNSLambdaConstruct extends Construct {
  static readonly TIMEOUT = Duration.seconds(30);

  public readonly fn: NodejsFunction;
  public readonly alias: Alias;
  public readonly integration: LambdaIntegration;
  public readonly role: Role;
  public readonly logGroup: LogGroup;
  public readonly timeoutMs: number;

  public readonly config: EnvVars;
  public readonly props: UNSLambdaConstructProps;

  lambdaRef(): { functionName: string; timeoutMs: number } {
    return { functionName: this.fn.functionName, timeoutMs: this.timeoutMs };
  }

  addPermissionsToRole(actions?: string[], resources?: string[]) {
    if (actions && actions.length > 0 && resources && resources.length > 0) {
      this.role.addToPolicy(
        new PolicyStatement({
          actions: actions,
          resources: resources,
        })
      );
    }
    return this;
  }

  constructor(scope: Construct, config: EnvVars, props: UNSLambdaConstructProps) {
    const { namingHelper, constructNamingHelper } = config.utils;
    super(scope, constructNamingHelper(...props.name));
    this.config = config;
    this.props = props;
    const timeout =
      props.timeoutSeconds === undefined ? UNSLambdaConstruct.TIMEOUT : Duration.seconds(props.timeoutSeconds);
    this.timeoutMs = timeout.toMilliseconds();

    const stack = Stack.of(this);

    const functionName = namingHelper('lmdb', props.serviceName, ...props.name);

    // Create log group
    this.logGroup = new LogGroup(this, constructNamingHelper('lg', props.serviceName, ...props.name), {
      logGroupName: `/aws/lambda/${functionName}`,
      retention: config.retention,
      encryptionKey: props.resources.kms,
      removalPolicy: config.removalPolicy,
    });

    // Define role
    this.role = new Role(this, constructNamingHelper(`role`, props.serviceName, ...props.name), {
      roleName: namingHelper(`role`, props.serviceName, ...props.name),
      assumedBy: new ServicePrincipal(`lambda.amazonaws.com`, { region: stack.env.region }),
    });

    // Allow writing to CW
    this.addPermissionsToRole(
      ['logs:CreateLogStream', 'logs:PutLogEvents'],
      [this.logGroup.logGroupArn, ...(this.props.iam?.cloudwatch ?? [])]
    );

    // Allow export of CW
    this.addPermissionsToRole(['logs:CreateExportTask'], this.props.iam?.cloudwatchExport ?? []);

    // Allow use of STS Assume Role
    this.addPermissionsToRole(['sts:AssumeRole'], props.iam?.assumableRolesArns);

    // Allow use of SQS Target Queues & DLQ
    this.addPermissionsToRole(
      ['sqs:SendMessage'],
      [...(props.iam?.sqsSend ?? []), ...(props.resources.dlq ? [props.resources.dlq.queueArn] : [])]
    );

    // Allow use of SSM Namespaces
    this.addPermissionsToRole(
      ['ssm:GetParameter', 'ssm:GetParametersByPath'],
      props.iam?.ssmNamespaces?.map(
        (namespace) => `arn:aws:ssm:${stack.env.region}:${stack.env.account}:parameter/${namespace}/*`
      )
    );

    // Allow use of Secrets Manager
    this.addPermissionsToRole(['secretsmanager:GetSecretValue'], props.iam?.sm);

    // Allow use of KMS Encryption Keys
    this.addPermissionsToRole(
      ['kms:Decrypt', 'kms:GenerateDataKey'],
      [props.resources.kms.keyArn, ...(props.iam?.kms ?? [])]
    );

    // Allow use of DynamoDB Access Configurations, independent perms per table
    for (const { arn, scan, read, write } of Object.values(props.iam?.dynamodb ?? {})) {
      this.addPermissionsToRole(
        [
          ...(scan ? ['dynamodb:Query', 'dynamodb:Scan'] : []),
          ...(read ? ['dynamodb:GetItem'] : []),
          ...(write
            ? ['dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:BatchWriteItem', 'dynamodb:DeleteItem']
            : []),
        ],
        [arn, `${arn}/index/*`]
      );
    }

    // Allow connecting to ElastiCache
    this.addPermissionsToRole(['elasticache:Connect'], props.iam?.elasticache);

    // Allow write to s3 bucket
    this.addPermissionsToRole(['s3:PutObject'], props.iam?.s3);

    for (const managedPolicy of [
      // Common roles
      'AWSXRayDaemonWriteAccess',
      'service-role/AWSLambdaBasicExecutionRole',
      // Allow SQS to trigger this lambda
      ...((props.triggers?.queues ?? []).length > 0 ? ['service-role/AWSLambdaSQSQueueExecutionRole'] : []),
      // Attach AWS Managed Policies dynamically based on triggers/VPC status
      ...(props.resources.vpc
        ? ['service-role/AWSLambdaVPCAccessExecutionRole', 'service-role/AWSLambdaENIManagementAccess']
        : []),
    ]) {
      this.role.addManagedPolicy(ManagedPolicy.fromAwsManagedPolicyName(managedPolicy));
    }

    // Initialize Nodejs Lambda Function
    this.fn = new NodejsFunction(this, `fn`, {
      functionName,
      runtime: props.runtime ?? Runtime.NODEJS_22_X,
      memorySize: props.memory ?? 512,
      timeout,
      handler: 'index.handler',
      code: Code.fromAsset(props.bundlePath, {}),
      codeSigningConfig: props.signingConfig,
      role: this.role,
      logGroup: this.logGroup,
      tracing: Tracing.ACTIVE,
      ...(props.resources.vpc
        ? {
            vpc: props.resources.vpc.ref,
            vpcSubnets: {
              subnets: props.resources.vpc.subnets,
            },
            securityGroups: props.resources.vpc.securityGroups,
          }
        : {}),
      environmentEncryption: props.resources.kms,
      environment: {
        NODE_OPTIONS: '--enable-source-maps',
        SERVICE_NAME: `NOTIFICATIONS_${props.serviceName}`.toUpperCase().replace(`-`, `_`),
        NAMESPACE_NAME: `NOTIFICATIONS_${config.project}-${config.env}`.toUpperCase().replace(`-`, `_`),
        // Prod environment drops prefix
        PREFIX: config.prefix,
        AWS_LAMBDA_NODEJS_DISABLE_CALLBACK_WARNING: `true`,
        LOG_LEVEL: config.debugMode ? `DEBUG` : `INFO`,
        //
        RELEASE_VERSION: config.version,
        // Enables FAIL_AT_* simulated errors in queue handlers - only where the e2e runner is deployed
        ENABLE_SIMULATED_ERRORS: String(config.deployE2ERunner),
        ...props.environment,
      },
      ...(props.resources.dlq
        ? {
            deadLetterQueue: props.resources.dlq,
            deadLetterQueueEnabled: true,
          }
        : {}),
    });

    // Alias name encodes the deployment version for observability.
    // Using a per-version construct ID means CDK creates a new alias on each version change
    // and destroys the previous one, keeping the alias list clean.
    //
    // Lambda::Permission FunctionName = alias ARN, max 140 chars:
    //   arn:aws:lambda:{region}:{12-digit-account}:function:{functionName}:{aliasName}
    // With eu-west-2 and a 12-digit account that overhead is 47 chars constant.
    const ARN_OVERHEAD = 47;
    const maxAliasLength = 140 - ARN_OVERHEAD - functionName.length - 1; // -1 for the colon before aliasName
    const aliasName = `release_${config.version.replace(/[^a-zA-Z0-9-_]/g, '_').slice(0, maxAliasLength - 8)}`; // 8 = 'release_'.length
    this.alias = new Alias(this, aliasName, {
      aliasName,
      version: this.fn.currentVersion,
    });
    this.alias.applyRemovalPolicy(RemovalPolicy.DESTROY);

    // SQS event sources target the alias so invocations are qualified and detectable via CloudTrail data events.
    for (const q of props.triggers?.queues ?? []) {
      this.alias.addEventSource(
        new SqsEventSource(q, { batchSize: props.triggers?.queueBatchSize ?? 10, reportBatchItemFailures: true })
      );
    }

    this.integration = new LambdaIntegration(this.alias);

    //// =====================================================
    // Scheduler
    //// =====================================================
    for (const s of props?.triggers?.schedule ?? []) {
      new Rule(this, config.utils.namingHelper(`scheduler`, this.props.serviceName), {
        schedule: s,
        targets: [new LambdaFunction(this.alias)],
      });
    }

    // Apply Checkov standard exclusion overrides
    applyCheckovSkips(this.fn, [
      ['CKV_AWS_117', 'Not all lambdas need to be in VPCs by design'],
      ['CKV_AWS_116', 'Lambda is not used for asynchronous processing'],
      ['CKV_AWS_115', 'Default concurrency limit is sufficient'],
    ]);
  }

  static baseFactory(serviceName: string, kind: 'http' | 'sqs' | 'schedule', signingConfig: CodeSigningConfig) {
    return (operationId: string) => ({
      serviceName,
      name: [operationId],
      bundlePath: `./../../../dist/${serviceName}/${kind}.${operationId}`,
      signingConfig: signingConfig,
    });
  }

  static baseSQSFactory(serviceName: string, signingConfig: CodeSigningConfig) {
    return UNSLambdaConstruct.baseFactory(serviceName, 'sqs', signingConfig);
  }
  static baseHTTPFactory(serviceName: string, signingConfig: CodeSigningConfig) {
    return UNSLambdaConstruct.baseFactory(serviceName, 'http', signingConfig);
  }
  static baseScheduleFactory(serviceName: string, signingConfig: CodeSigningConfig) {
    return UNSLambdaConstruct.baseFactory(serviceName, 'schedule', signingConfig);
  }
}
