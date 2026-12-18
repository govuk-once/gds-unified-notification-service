import { After, Before, BeforeAll, setDefaultTimeout, setWorldConstructor } from '@cucumber/cucumber';
import { config } from '@infra/cdk/config';
import {
  ApiKeys,
  Domains,
  domainName,
  fetchApiKeys,
  fetchPortalTestCredentials,
  resolveDomains,
} from '@shared/credentials';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { clearAdminUser, seedInactiveUser, seedSuperAdmin, type TableConfig } from '@test/e2e/helpers/portalAdmin';
import { authenticatePortalUser } from '@test/e2e/helpers/portalAuth';
import { prepareDispatchAgent } from '@test/e2e/helpers/client';
import { Agent } from 'undici';
import CustomWorld from '@test/e2e/support/world';

setWorldConstructor(CustomWorld);
setDefaultTimeout(30 * 1000); // 30 second timeout

/*
 * Cucumber creates a fresh World for each scenario.
 * Cache the BeforeAll resources outside the World so each scenario can reuse them.
 * NOTE: Cucumber runs BeforeAll once in each parallel worker.
 */
interface PortalSetupResult {
  portalDomain: string;
  tokens: { superAdmin: string; noroles: string; inactive: string };
}

const ssmGet = async (ssm: SSMClient, path: string): Promise<string> => {
  const { Parameter } = await ssm.send(new GetParameterCommand({ Name: path }));
  if (!Parameter?.Value) throw new Error(`SSM parameter not found: ${path}`);
  return Parameter.Value;
};

const getTableConfig = async (ssm: SSMClient, path: string): Promise<TableConfig> => {
  const raw = await ssmGet(ssm, `/${config.env}/${path}`);
  return JSON.parse(raw) as TableConfig;
};

const initPortalSetup = async (): Promise<PortalSetupResult> => {
  const ssm = new SSMClient({ region: config.region });
  const dynamo = new DynamoDBClient({ region: config.region });

  const [credentials, userPoolId, clientId, usersTable, rolesTable, portalDomain] = await Promise.all([
    fetchPortalTestCredentials(),
    ssmGet(ssm, `/${config.env}/portal/cognito/userPoolId`),
    ssmGet(ssm, `/${config.env}/portal/cognito/userPoolClientId`),
    getTableConfig(ssm, 'portal/admin/users/table/attributes'),
    getTableConfig(ssm, 'portal/admin/role-assignments/table/attributes'),
    domainName('portal'),
  ]);

  const [superAdmin, noroles, inactive] = await Promise.all([
    authenticatePortalUser(credentials.superAdmin, userPoolId, clientId),
    authenticatePortalUser(credentials.noroles, userPoolId, clientId),
    authenticatePortalUser(credentials.inactive, userPoolId, clientId),
  ]);

  const adminConfig = { usersTable, rolesTable, dynamo };
  await Promise.all([
    seedSuperAdmin(superAdmin.sub, credentials.superAdmin.email, adminConfig),
    clearAdminUser(noroles.sub, adminConfig),
    seedInactiveUser(inactive.sub, credentials.inactive.email, adminConfig),
  ]);

  return {
    portalDomain,
    tokens: { superAdmin: superAdmin.idToken, noroles: noroles.idToken, inactive: inactive.idToken },
  };
};

let dispatchAgent: Agent;
let apiKeys: ApiKeys;
let domains: Domains;
let portalSetup: PortalSetupResult | undefined;

BeforeAll(async function () {
  dispatchAgent = await prepareDispatchAgent();
  const usePrivateGateway = config.isE2ERunner;
  const flexKeyMarker = usePrivateGateway ? 'private' : 'e2e';

  apiKeys = await fetchApiKeys(flexKeyMarker);
  domains = await resolveDomains(usePrivateGateway);
});

Before(function (this: CustomWorld) {
  this.applyDispatchConfig(dispatchAgent, apiKeys, domains);
});

Before({ tags: '@Portal' }, async function (this: CustomWorld) {
  portalSetup ??= await initPortalSetup();
  this.applyPortalConfig(portalSetup.portalDomain, portalSetup.tokens);
});

Before({ tags: '@CIOnly' }, function () {
  const isCI = config.isE2ERunner || process.env.GITHUB_ACTIONS === 'true';
  if (!isCI) return 'skipped';
});

After(async function (this: CustomWorld) {
  const results = await Promise.allSettled(this.cleanups.map((clean) => clean()));
  const failures = results.flatMap((result, index) =>
    result.status === 'rejected' ? [{ index, reason: result.reason }] : []
  );

  if (failures.length > 0) {
    const details = failures
      .map(({ index, reason }) => {
        const message = reason instanceof Error ? `${reason.name}: ${reason.message}\n${reason.stack}` : String(reason);
        return `Cleanup ${index + 1}: ${message}`;
      })
      .join('\n');
    // Doesn't fail the test if clean up fails
    this.log(`⚠️ E2E cleanup failed (${failures.length}):\n${details}`);
  }
});
