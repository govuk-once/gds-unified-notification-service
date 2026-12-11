import { EnvVars } from '@infra/cdk/config';
import { UNSFlexResource } from '@infra/cdk/constructs/UNSFlexResources';
import { CfnOutput, Stack, StackProps, Tags } from 'aws-cdk-lib';
import { ArnPrincipal, Policy, PolicyStatement, Role } from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export class UNSFlexStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps, config: EnvVars, resources: { flex: UNSFlexResource }) {
    super(scope, id, props);

    if (config.featureFlag.flexEvo && config.ssm.flexEvo.consumers.length > 0) {
      for (const consumer of config.ssm.flexEvo.consumers) {
        const roleName = config.utils.namingHelper(`iamr-flex-evo-invoker`, consumer.accountId);

        const invokerRole = new Role(this, roleName, {
          roleName,
          assumedBy: new ArnPrincipal(consumer.roleArn),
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
