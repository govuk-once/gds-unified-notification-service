import { EnvVars } from '@infra/cdk/config';
import { UNSAPIGatewayGateway } from '@infra/cdk/constructs/bases/UNSApiGatewayConstruct';
import { UNSCloudFrontConstruct } from '@infra/cdk/constructs/bases/UNSCloudFrontConstruct';
import { UNSCognitoConstruct } from '@infra/cdk/constructs/bases/UNSCognitoConstruct';
import { UNSDynamoDb } from '@infra/cdk/constructs/bases/UNSDynamoDBConstruct';
import { UNSKMSConstruct } from '@infra/cdk/constructs/bases/UNSKMSConstruct';
import { UNSLambdaConstruct } from '@infra/cdk/constructs/bases/UNSLambdaConstruct';
import { UNSS3Bucket } from '@infra/cdk/constructs/bases/UNSS3BucketConstruct';
import { UNSCommon } from '@infra/cdk/constructs/UNSCommon';
import { UNSGlobalStack } from '@infra/cdk/constructs/UNSGlobalStack';
import { SSMFromObject } from '@infra/cdk/utils/SSMFromObject';
import SSMParameters from '@shared/ssmParameter';
import { Stack, StackProps } from 'aws-cdk-lib';
import { AuthorizationType, CognitoUserPoolsAuthorizer } from 'aws-cdk-lib/aws-apigateway';
import { UserPool } from 'aws-cdk-lib/aws-cognito';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import { resolve } from 'node:path';

export class UNSAdminPortalStack extends Stack {
  public readonly cloudFront: UNSCloudFrontConstruct;

  constructor(
    scope: Construct,
    id: string,
    props: StackProps,
    config: EnvVars,
    resources: { global: UNSGlobalStack; common: UNSCommon }
  ) {
    super(scope, id, props);

    const kms = new UNSKMSConstruct(this, config, {
      name: ['kms', 'portal'],
      policies: {
        root: true,
        lambdas: true,
        cloudwatch: true,
      },
    }).key;

    const portalBaseUrl = `https://${config.isPersistentEnv ? 'portal' : config.utils.namingHelper('portal')}.${config.ssm.hostedZoneName}`;

    const cognito = new UNSCognitoConstruct(this, config, {
      portalBaseUrl,
      cssPath: resolve(import.meta.dirname, '../assets/cognito-portal.css'),
    });

    // Import the Cognito User Pool as an L2 construct for use with the authorizer
    const userPool = UserPool.fromUserPoolId(
      this,
      config.utils.constructNamingHelper('portal', 'users', 'imported'),
      cognito.userPool.ref
    );

    const cognitoAuthorizer = new CognitoUserPoolsAuthorizer(
      this,
      config.utils.constructNamingHelper('portal', 'cognito', 'authorizer'),
      {
        cognitoUserPools: [userPool],
        authorizerName: config.utils.namingHelper('portal', 'cognito', 'authorizer'),
        resultsCacheTtl: config.isPersistentEnv ? undefined : undefined,
      }
    );

    //// =====================================================
    // DynamoDB Tables
    //// =====================================================
    const adminUsersTable = new UNSDynamoDb(this, config, {
      name: ['portal', 'admin', 'users'],
      partitionKey: 'userId',
      pointInTimeRecovery: true,
      resources: { kms },
    });

    const adminRoleAssignmentsTable = new UNSDynamoDb(this, config, {
      name: ['portal', 'admin', 'role-assignments'],
      partitionKey: 'userId',
      sortKey: 'roleAssignmentId',
      pointInTimeRecovery: true,
      resources: { kms },
    });

    const serviceName = 'portal-backend';
    const baseHTTP = UNSLambdaConstruct.baseHTTPFactory(serviceName, resources.common.codeSigning);

    const adminTableIam = {
      adminUsers: adminUsersTable.permissions.readOnlyById,
      adminRoleAssignments: adminRoleAssignmentsTable.permissions.readOnly,
    };

    const getHealthcheck = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`getHealthcheck`),
      environment: {},
      resources: { kms },
      iam: {
        ssmNamespaces: [config.namespace],
        dynamodb: adminTableIam,
      },
    });

    const getMe = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`getMe`),
      environment: {},
      resources: { kms },
      iam: {
        ssmNamespaces: [config.namespace],
        dynamodb: adminTableIam,
      },
    });

    const originHeaderSecret = new Secret(this, 'portalOriginHeaderSecret', {
      secretName: `${config.prefix}/cloudfront/portal/origin-secret`,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({}),
        generateStringKey: 'token',
        passwordLength: 64,
        excludeCharacters: '/@"',
      },
    });

    const gateway = new UNSAPIGatewayGateway(this, config, {
      type: 'PUBLIC',
      name: [`portal`],
      description: `API Gateway for Admin Portal`,
      authorizer: cognitoAuthorizer,
      authorizationType: AuthorizationType.COGNITO,
      originHeaderSecret,
      resources: { kms },
      basePath: '/api',
    })
      .GET(`getStatusV1`, `/v1/status`, getHealthcheck.integration)
      .GET(`getCurrentUser`, `/v1/me`, getMe.integration);

    const frontendBucket = new UNSS3Bucket(this, config, {
      name: ['portal', 'frontend'],
    });

    this.cloudFront = new UNSCloudFrontConstruct(this, config, {
      name: ['portal', 'cloudfront'],
      domain: 'portal',
      defaultOrigin: {
        gateway,
        stageName: 'api',
        pathPattern: '/api/*',
      },
      staticOrigin: {
        bucket: frontendBucket.bucket,
      },
      originHeaderSecret,
      waf: {
        cloudfrontWebAclArn: config.isEphemeral ? undefined : resources.global.cloudfrontWebAclArn,
      },
      resources: { kms },
    });

    SSMFromObject(this, config, {
      [SSMParameters.Portal.Cognito.UserPoolId.Path]: cognito.userPool.ref,
      [SSMParameters.Portal.Cognito.UserPoolClientId.Path]: cognito.userPoolClient.ref,
      [SSMParameters.Portal.Cognito.Domain.Path]: cognito.domainBaseUrl,
      [SSMParameters.Portal.Cognito.SignInUrl.Path]: cognito.signInUrl,
      [SSMParameters.Portal.Frontend.BucketName.Path]: frontendBucket.bucket.bucketName,
      [SSMParameters.Portal.CloudFront.DistributionId.Path]: this.cloudFront.distribution.distributionId,
      [SSMParameters.Portal.Admin.UsersTable.Attributes.Path]: adminUsersTable.attributes,
      [SSMParameters.Portal.Admin.RoleAssignmentsTable.Attributes.Path]: adminRoleAssignmentsTable.attributes,
    });
  }
}
