import { EnvVars } from '@infra/cdk/config';
import { Stack } from 'aws-cdk-lib';
import {
  CfnUserPool,
  CfnUserPoolClient,
  CfnUserPoolDomain,
  CfnUserPoolUICustomizationAttachment,
} from 'aws-cdk-lib/aws-cognito';
import { Construct } from 'constructs';
import { readFileSync } from 'node:fs';

export interface UNSCognitoConstructProps {
  readonly portalBaseUrl: string;
  readonly cssPath: string;
}

export class UNSCognitoConstruct extends Construct {
  public readonly userPool: CfnUserPool;
  public readonly userPoolClient: CfnUserPoolClient;
  public readonly domainBaseUrl: string;
  public readonly signInUrl: string;

  constructor(scope: Construct, config: EnvVars, props: UNSCognitoConstructProps) {
    super(scope, config.utils.constructNamingHelper('portal', 'cognito'));

    this.userPool = new CfnUserPool(this, config.utils.constructNamingHelper('portal', 'users'), {
      userPoolName: config.utils.namingHelper('portal', 'users'),
      adminCreateUserConfig: {
        allowAdminCreateUserOnly: true,
        unusedAccountValidityDays: 1,
      },
      usernameAttributes: ['email'],
      usernameConfiguration: { caseSensitive: false },
      schema: [{ name: 'email', attributeDataType: 'String', required: true, mutable: true }],
      policies: {
        passwordPolicy: {
          minimumLength: 12,
          requireUppercase: true,
          requireLowercase: true,
          requireNumbers: true,
          requireSymbols: true,
        },
      },
      mfaConfiguration: 'ON',
      enabledMfas: ['SOFTWARE_TOKEN_MFA'],
      accountRecoverySetting: {
        recoveryMechanisms: [{ name: 'verified_email', priority: 1 }],
      },
      deletionProtection: config.isPersistentEnv ? 'ACTIVE' : 'INACTIVE',
    });
    this.userPool.applyRemovalPolicy(config.removalPolicy);

    const cognitoDomain = new CfnUserPoolDomain(this, config.utils.constructNamingHelper('portal', 'auth'), {
      domain: config.utils.namingHelper('portal', 'auth'),
      userPoolId: this.userPool.ref,
    });

    this.userPoolClient = new CfnUserPoolClient(this, config.utils.constructNamingHelper('portal', 'client'), {
      userPoolId: this.userPool.ref,
      clientName: config.utils.namingHelper('portal', 'client'),
      generateSecret: false,
      explicitAuthFlows: ['ALLOW_USER_SRP_AUTH', 'ALLOW_REFRESH_TOKEN_AUTH'],
      // Maps UserNotFoundException → NotAuthorizedException so both return the same generic error
      preventUserExistenceErrors: 'ENABLED',
      allowedOAuthFlows: ['code'],
      allowedOAuthFlowsUserPoolClient: true,
      allowedOAuthScopes: ['email', 'openid', 'profile'],
      callbackUrLs: [`${props.portalBaseUrl}/callback`],
      logoutUrLs: [`${props.portalBaseUrl}/`],
      supportedIdentityProviders: ['COGNITO'],
    });

    const uiCustomization = new CfnUserPoolUICustomizationAttachment(
      this,
      config.utils.constructNamingHelper('portal', 'uiCustomization'),
      {
        userPoolId: this.userPool.ref,
        clientId: this.userPoolClient.ref,
        css: readFileSync(props.cssPath, 'utf8'),
      }
    );
    // Domain must be Active before the UI customization can be attached
    uiCustomization.addDependency(cognitoDomain);

    const region = Stack.of(this).region;
    this.domainBaseUrl = `https://${cognitoDomain.ref}.auth.${region}.amazoncognito.com`;
    const callbackUrl = `${props.portalBaseUrl}/callback`;
    this.signInUrl = [
      this.domainBaseUrl,
      `/login?client_id=${this.userPoolClient.ref}`,
      `&response_type=code`,
      `&scope=email+openid+profile`,
      `&redirect_uri=${encodeURIComponent(callbackUrl)}`,
    ].join('');
  }
}
