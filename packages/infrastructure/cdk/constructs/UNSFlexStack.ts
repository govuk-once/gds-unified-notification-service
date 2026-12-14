import { EnvVars } from '@infra/cdk/config';
import { UNSKMSConstruct } from '@infra/cdk/constructs/bases/UNSKMSConstruct';
import { UNSFlexResource } from '@infra/cdk/constructs/UNSFlexResources';
import { CfnOutput, Stack, StackProps, Tags } from 'aws-cdk-lib';
import { AccountPrincipal, Effect, Policy, PolicyStatement, Role } from 'aws-cdk-lib/aws-iam';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';

export class UNSFlexStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps, config: EnvVars, resources: { flex: UNSFlexResource }) {
    super(scope, id, props);

    if (config.featureFlag.flexEvo && config.ssm.flexEvo.consumers.length > 0) {
      const flexEvoConsumerKMS = new UNSKMSConstruct(this, config, {
        name: ['kms', 'flex-evo', 'consumer'],
        policies: {
          root: true,
          lambdas: true,
          cloudwatch: true,
        },
      });

      for (const consumer of config.ssm.flexEvo.consumers) {
        const roleName = config.utils.namingHelper(`iamr-flex-evo-invoker`, consumer.accountId);

        // AWS validates that specific cross-account role ARNs exist at creation time.
        // AccountPrincipal passes that check; the ArnLike condition pins access to the
        // exact role ARN at runtime — equivalent security, deploy-order independent.
        const invokerRole = new Role(this, roleName, {
          roleName,
          assumedBy: new AccountPrincipal(consumer.accountId).withConditions({
            ArnLike: { 'aws:PrincipalArn': consumer.roleArn },
          }),
        });
        invokerRole.node.addDependency(resources.flex.gateway.restApi);

        invokerRole.attachInlinePolicy(
          new Policy(this, config.utils.namingHelper(`iamrpol-flex-evo-invoker`, consumer.accountId), {
            statements: [
              new PolicyStatement({
                actions: ['execute-api:Invoke'],
                resources: [resources.flex.gateway.restApi.arnForExecuteApi()],
              }),
            ],
          })
        );

        const evoConsumerSecret = new Secret(
          this,
          config.utils.namingHelper('flex-evo', 'consumer-secret', consumer.accountId),
          {
            secretName: `${config.prefix}/flex-evo/consumer/${consumer.accountId}`,
            description: `Consumer secret for flex-evo gateway — account ${consumer.accountId}`,
            encryptionKey: flexEvoConsumerKMS.key,
          }
        );

        flexEvoConsumerKMS.key.addToResourcePolicy(
          new PolicyStatement({
            sid: `AllowEvoConsumer${consumer.accountId}ToDecrypt`,
            effect: Effect.ALLOW,
            principals: [
              new AccountPrincipal(consumer.accountId).withConditions({
                ArnLike: { 'aws:PrincipalArn': consumer.roleArn },
              }),
            ],
            actions: ['kms:Decrypt', 'kms:DescribeKey'],
            resources: ['*'],
          })
        );

        evoConsumerSecret.addToResourcePolicy(
          new PolicyStatement({
            sid: `AllowEvoConsumer${consumer.accountId}ToReadSecret`,
            effect: Effect.ALLOW,
            principals: [
              new AccountPrincipal(consumer.accountId).withConditions({
                ArnLike: { 'aws:PrincipalArn': consumer.roleArn },
              }),
            ],
            actions: ['secretsmanager:GetSecretValue', 'secretsmanager:DescribeSecret'],
            resources: ['*'],
          })
        );
      }
    }

    this.applyTags(config);
  }

  private applyTags(config: EnvVars) {
    const problematicResourceTypes = [
      `AWS::ElastiCache::User`,
      `AWS::ElastiCache::UserGroup`,
      `AWS::ElastiCache::ServerlessCache`,
    ];

    for (const [key, value] of Object.entries(config.defaultTags())) {
      Tags.of(this).add(key, value, { excludeResourceTypes: problematicResourceTypes });
    }

    const metadata = new Construct(this, `metadata`);
    for (const [key, value] of Object.entries(config.defaultTags())) {
      new CfnOutput(metadata, key, {
        description: `Build metadata - ${key}`,
        value: value,
      });
    }
  }
}
