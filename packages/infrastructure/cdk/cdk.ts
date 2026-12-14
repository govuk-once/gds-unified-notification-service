#!/usr/bin/env node
import { UNSAdminPortalStack } from '@infra/cdk/constructs/UNSAdminPortalStack';
import { UNSFlexStack } from '@infra/cdk/constructs/UNSFlexStack';
import { UNSTestingStack } from '@infra/cdk/constructs/UNSTestingStack';
import * as cdk from 'aws-cdk-lib';
import { config } from './config';
import { UNSAlarmsStack } from './constructs/UNSAlarmsStack';
import { UNSGlobalStack } from './constructs/UNSGlobalStack';
import { UNSStack } from './constructs/UNSStack';

// Initializes a new instance of the cdk app
const app = new cdk.App();

// Global (us-east-1) stack - hosts resources that AWS requires to be deployed to
// us-east-1 regardless of the environment's primary region (e.g. the CLOUDFRONT scoped
// WAF Web ACL). Deployed into the same AWS account as the main stack.
export const globalStack = new UNSGlobalStack(
  app,
  config.utils.namingHelper('global-stack'),
  {
    env: {
      account: process.env.CDK_DEFAULT_ACCOUNT,
      region: config.global.region,
    },
    crossRegionReferences: true,
  },
  config
);

export const stack = new UNSStack(
  app,
  config.utils.namingHelper('stack'),
  {
    env: {
      account: process.env.CDK_DEFAULT_ACCOUNT,
      region: process.env.CDK_DEFAULT_REGION,
    },
    crossRegionReferences: true,
  },
  config,
  globalStack
);

export const flexStack = config.featureFlag.flexEvo
  ? new UNSFlexStack(
      app,
      config.utils.namingHelper('flex-stack'),
      {
        env: {
          account: process.env.CDK_DEFAULT_ACCOUNT,
          region: process.env.CDK_DEFAULT_REGION,
        },
      },
      config,
      { flex: stack.flex }
    )
  : undefined;

export const alarmsStack = new UNSAlarmsStack(
  app,
  config.utils.namingHelper('alarms-stack'),
  {
    env: {
      account: process.env.CDK_DEFAULT_ACCOUNT,
      region: process.env.CDK_DEFAULT_REGION,
    },
  },
  config,
  stack.resourceNames()
);

export const testingStack = config.deployE2ERunner
  ? new UNSTestingStack(
      app,
      config.utils.namingHelper('e2e-testing-stack'),
      {
        env: {
          account: process.env.CDK_DEFAULT_ACCOUNT,
          region: process.env.CDK_DEFAULT_REGION,
        },
      },
      config,
      {
        vpc: stack.common.vpc.vpc,
        securityGroups: [stack.common.vpc.securityGroups.privateEgress],
        kms: stack.common.kms,
        messagesTable: stack.common.dynamodb.messages.table,
        campaignsTable: stack.common.dynamodb.campaigns.table,
        groupStoreTable: stack.common.dynamodb.groupStore?.table,
      }
    )
  : undefined;

export const adminPortalStack = config.featureFlag.adminPortal
  ? new UNSAdminPortalStack(
      app,
      config.utils.namingHelper('admin-portal-stack'),
      {
        env: {
          account: process.env.CDK_DEFAULT_ACCOUNT,
          region: process.env.CDK_DEFAULT_REGION,
        },
      },
      config,
      { global: globalStack, common: stack.common }
    )
  : undefined;

alarmsStack.addStackDependency(stack);
flexStack?.addStackDependency(stack);
testingStack?.addStackDependency(stack);
adminPortalStack?.addStackDependency(stack);
