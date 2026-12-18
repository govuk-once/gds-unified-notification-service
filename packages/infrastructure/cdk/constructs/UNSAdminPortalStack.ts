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

type SharedPortal = NonNullable<EnvVars['sandbox']['shared']['portal']>;
type TableIam = { arn: string; read: boolean; scan: boolean; write: boolean };

export class UNSAdminPortalStack extends Stack {
  public readonly cloudFront: UNSCloudFrontConstruct;

  private cognitoAuthorizer!: CognitoUserPoolsAuthorizer;
  private cognitoUserPoolId!: string;
  private cognitoUserPoolClientId!: string;
  private cognitoDomain!: string;
  private cognitoSignInUrl!: string;
  private adminTableIam!: { adminUsers: TableIam; adminRoleAssignments: TableIam };
  private adminUsersTableAttributes!: UNSDynamoDb['attributes'];
  private adminRoleAssignmentsTableAttributes!: UNSDynamoDb['attributes'];
  private extraKmsArns: string[] = [];

  constructor(
    scope: Construct,
    id: string,
    props: StackProps,
    config: EnvVars,
    resources: { global: UNSGlobalStack; common: UNSCommon }
  ) {
    super(scope, id, props);

    // KMS key is always created: used to encrypt this env's Lambda functions, secrets, etc.
    const kms = new UNSKMSConstruct(this, config, {
      name: ['kms', 'portal'],
      policies: {
        root: true,
        lambdas: true,
        cloudwatch: true,
      },
    }).key;

    const portalBaseUrl = `https://${config.isPersistentEnv ? 'portal' : config.utils.namingHelper('portal')}.${config.ssm.hostedZoneName}`;

    //// =====================================================
    // Cognito + DynamoDB: import from dev or create fresh
    // Sandbox/ephemeral envs import dev's resources when available to avoid
    // re-provisioning test users per deployment.
    //// =====================================================

    if (!config.isPersistentEnv && config.sandbox.shared.portal !== null) {
      this.imports(config, config.sandbox.shared.portal);
    } else {
      const cognito = new UNSCognitoConstruct(this, config, {
        portalBaseUrl,
        cssPath: resolve(import.meta.dirname, '../assets/cognito-portal.css'),
      });

      const userPool = UserPool.fromUserPoolId(
        this,
        config.utils.constructNamingHelper('portal', 'users', 'imported'),
        cognito.userPool.ref
      );

      this.cognitoAuthorizer = new CognitoUserPoolsAuthorizer(
        this,
        config.utils.constructNamingHelper('portal', 'cognito', 'authorizer'),
        {
          cognitoUserPools: [userPool],
          authorizerName: config.utils.namingHelper('portal', 'cognito', 'authorizer'),
        }
      );

      this.cognitoUserPoolId = cognito.userPool.ref;
      this.cognitoUserPoolClientId = cognito.userPoolClient.ref;
      this.cognitoDomain = cognito.domainBaseUrl;
      this.cognitoSignInUrl = cognito.signInUrl;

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

      this.adminTableIam = {
        adminUsers: adminUsersTable.permissions.readOnlyById,
        adminRoleAssignments: adminRoleAssignmentsTable.permissions.readOnly,
      };
      this.adminUsersTableAttributes = adminUsersTable.attributes;
      this.adminRoleAssignmentsTableAttributes = adminRoleAssignmentsTable.attributes;

      this.exports(config, kms.keyArn);
    }

    //// =====================================================
    // Lambda handlers (always env-specific)
    //// =====================================================

    const serviceName = 'portal-backend';
    const baseHTTP = UNSLambdaConstruct.baseHTTPFactory(serviceName, resources.common.codeSigning);

    const getHealthcheck = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`getHealthcheck`),
      environment: {},
      resources: { kms },
      iam: {
        ssmNamespaces: [config.namespace],
        dynamodb: this.adminTableIam,
        kms: this.extraKmsArns,
      },
    });

    const getMe = new UNSLambdaConstruct(this, config, {
      ...baseHTTP(`getMe`),
      environment: {},
      resources: { kms },
      iam: {
        ssmNamespaces: [config.namespace],
        dynamodb: this.adminTableIam,
        kms: this.extraKmsArns,
      },
    });

    //// =====================================================
    // API Gateway, CloudFront, S3 (always env-specific)
    //// =====================================================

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
      authorizer: this.cognitoAuthorizer,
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
      [SSMParameters.Portal.Cognito.UserPoolId.Path]: this.cognitoUserPoolId,
      [SSMParameters.Portal.Cognito.UserPoolClientId.Path]: this.cognitoUserPoolClientId,
      [SSMParameters.Portal.Cognito.Domain.Path]: this.cognitoDomain,
      [SSMParameters.Portal.Cognito.SignInUrl.Path]: this.cognitoSignInUrl,
      [SSMParameters.Portal.Frontend.BucketName.Path]: frontendBucket.bucket.bucketName,
      [SSMParameters.Portal.CloudFront.DistributionId.Path]: this.cloudFront.distribution.distributionId,
      [SSMParameters.Portal.Admin.UsersTable.Attributes.Path]: this.adminUsersTableAttributes,
      [SSMParameters.Portal.Admin.RoleAssignmentsTable.Attributes.Path]: this.adminRoleAssignmentsTableAttributes,
    });
  }

  private imports(config: EnvVars, sharedPortal: SharedPortal) {
    const importedUserPool = UserPool.fromUserPoolId(
      this,
      config.utils.constructNamingHelper('portal', 'users', 'imported'),
      sharedPortal.userPoolId
    );

    this.cognitoAuthorizer = new CognitoUserPoolsAuthorizer(
      this,
      config.utils.constructNamingHelper('portal', 'cognito', 'authorizer'),
      {
        cognitoUserPools: [importedUserPool],
        authorizerName: config.utils.namingHelper('portal', 'cognito', 'authorizer'),
      }
    );

    this.cognitoUserPoolId = sharedPortal.userPoolId;
    this.cognitoUserPoolClientId = sharedPortal.userPoolClientId;
    this.cognitoDomain = sharedPortal.cognitoDomain;
    this.cognitoSignInUrl = sharedPortal.cognitoSignInUrl;

    this.adminTableIam = {
      adminUsers: { arn: sharedPortal.adminUsersTableArn, read: true, scan: false, write: false },
      adminRoleAssignments: { arn: sharedPortal.adminRoleAssignmentsTableArn, read: true, scan: true, write: false },
    };
    this.adminUsersTableAttributes = sharedPortal.adminUsersTableAttributes;
    this.adminRoleAssignmentsTableAttributes = sharedPortal.adminRoleAssignmentsTableAttributes;

    // Dev's DynamoDB tables are encrypted with dev's KMS key — grant Lambda decrypt access
    this.extraKmsArns = [sharedPortal.kmsArn];
  }

  private exports(config: EnvVars, kmsArn: string) {
    if (!config.exportResourcesForDevSandboxUse) return;

    const portalConfig: typeof config.sandbox.shared.portal = {
      userPoolId: this.cognitoUserPoolId,
      userPoolClientId: this.cognitoUserPoolClientId,
      cognitoDomain: this.cognitoDomain,
      cognitoSignInUrl: this.cognitoSignInUrl,
      kmsArn,
      adminUsersTableArn: this.adminTableIam.adminUsers.arn,
      adminUsersTableAttributes: this.adminUsersTableAttributes,
      adminRoleAssignmentsTableArn: this.adminTableIam.adminRoleAssignments.arn,
      adminRoleAssignmentsTableAttributes: this.adminRoleAssignmentsTableAttributes,
    };

    SSMFromObject(this, config, { 'shared/portal': portalConfig }, { omitNamespace: true });
  }
}
