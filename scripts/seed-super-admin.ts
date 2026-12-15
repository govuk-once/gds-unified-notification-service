// Ensures a Cognito user (looked up by email) has an active record in the portal admin-users table
// and a SUPER_ADMIN role assignment in the admin-role-assignments table. Idempotent — safe to run
// multiple times. Intended as a post-deployment step to bootstrap root users onto the platform.
//
// Usage:
//   pnpm run seed:super-admin --env uns-dev --email example@example.gov.uk
//
// The --env flag is the SSM prefix (matches the PREFIX env var used by Lambda, e.g. uns-dev).
// AWS credentials must be present in the environment (AWS_ACCESS_KEY_ID etc. or a named profile).
import { CognitoIdentityProviderClient, ListUsersCommand } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient, GetItemCommand, PutItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { randomUUID } from 'node:crypto';
import { Colors, unwrap } from './helpers';

// ---------------------------------------------------------------------------
// Arg parsing
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const getArg = (flag: string): string | undefined => {
  const idx = args.indexOf(flag);
  return idx !== -1 ? args[idx + 1] : undefined;
};

const env = getArg('--env');
const email = getArg('--email');

if (!env || !email) {
  console.error(Colors.red('Usage: pnpm run seed:super-admin --env <ssm-prefix> --email <email>'));
  console.error('  Example: pnpm run seed:super-admin --env uns-dev --email example@example.gov.uk');
  process.exit(1);
}

if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
  console.error(Colors.red('AWS credentials not found. Run: eval $(gds-cli aws <accountName> -e)'));
  process.exit(1);
}

// ---------------------------------------------------------------------------
// AWS clients
// ---------------------------------------------------------------------------

const region = process.env.AWS_REGION ?? 'eu-west-2';
const ssm = new SSMClient({ region });
const cognito = new CognitoIdentityProviderClient({ region });
const dynamo = new DynamoDBClient({ region });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ssmGet = async (path: string): Promise<string> => {
  const { Parameter } = await ssm.send(new GetParameterCommand({ Name: path }));
  if (!Parameter?.Value) throw new Error(`SSM parameter not found: ${path}`);
  return Parameter.Value;
};

interface TableAttributes {
  name: string;
  hashKey: string;
  rangeKey?: string | null;
}

const getTableAttributes = async (paramPath: string): Promise<TableAttributes> => {
  const raw = await ssmGet(`/${env}/${paramPath}`);
  return JSON.parse(raw) as TableAttributes;
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

console.log(Colors.cyan(`\nSeeding SUPER_ADMIN for ${email} in environment: ${env}\n`));

// 1. Fetch infrastructure config from SSM
console.log('  Fetching config from SSM...');
const [userPoolId, usersTable, rolesTable] = await Promise.all([
  ssmGet(`/${env}/portal/cognito/userPoolId`),
  getTableAttributes('portal/admin/users/table/attributes'),
  getTableAttributes('portal/admin/role-assignments/table/attributes'),
]);
console.log(Colors.green(`  ✓ User Pool ID: ${userPoolId}`));
console.log(Colors.green(`  ✓ Users table:  ${usersTable.name}`));
console.log(Colors.green(`  ✓ Roles table:  ${rolesTable.name}`));

// 2. Look up the Cognito user by email
console.log(`\n  Looking up Cognito user for ${email}...`);
const { Users: cognitoUsers } = await cognito.send(
  new ListUsersCommand({
    UserPoolId: userPoolId,
    Filter: `email = "${email}"`,
    Limit: 1,
  })
);

if (!cognitoUsers || cognitoUsers.length === 0) {
  console.error(Colors.red(`\n  ✘ No Cognito user found with email: ${email}`));
  console.error('    The user must have been invited and have a confirmed Cognito account first.');
  process.exit(1);
}

const cognitoUser = cognitoUsers[0];
const sub = cognitoUser.Attributes?.find((a) => a.Name === 'sub')?.Value;
if (!sub) {
  console.error(Colors.red('  ✘ Cognito user has no sub attribute'));
  process.exit(1);
}
console.log(Colors.green(`  ✓ Found Cognito user, sub: ${sub}`));

// 3. Ensure user record exists in admin-users table (create or activate)
console.log('\n  Checking admin-users table...');
const [existingUser, userErr] = await unwrap(
  dynamo.send(
    new GetItemCommand({
      TableName: usersTable.name,
      Key: marshall({ [usersTable.hashKey]: sub }),
    })
  )
);
if (userErr) throw userErr;

if (existingUser?.Item) {
  const record = unmarshall(existingUser.Item);
  if (record.isActive === false) {
    console.log('    User exists but is inactive — updating isActive=true');
  } else {
    console.log(Colors.green('    User record already exists and is active, skipping create'));
  }
}

await dynamo.send(
  new PutItemCommand({
    TableName: usersTable.name,
    Item: marshall({ [usersTable.hashKey]: sub, email, isActive: true }),
  })
);
console.log(Colors.green('  ✓ User record upserted'));

// 4. Check whether a SUPER_ADMIN role assignment already exists
console.log('\n  Checking for existing SUPER_ADMIN role assignment...');
const { Items: existingRoles } = await dynamo.send(
  new QueryCommand({
    TableName: rolesTable.name,
    KeyConditionExpression: `${rolesTable.hashKey} = :userId`,
    FilterExpression: 'roleName = :roleName AND #scope = :scope',
    ExpressionAttributeNames: { '#scope': 'scope' },
    ExpressionAttributeValues: marshall({ ':userId': sub, ':roleName': 'SUPER_ADMIN', ':scope': '*' }),
  })
);

if (existingRoles && existingRoles.length > 0) {
  console.log(Colors.green('  ✓ SUPER_ADMIN role assignment already exists, skipping'));
} else {
  const roleAssignmentId = randomUUID();
  await dynamo.send(
    new PutItemCommand({
      TableName: rolesTable.name,
      Item: marshall({
        [rolesTable.hashKey]: sub,
        [rolesTable.rangeKey ?? 'roleAssignmentId']: roleAssignmentId,
        roleName: 'SUPER_ADMIN',
        scope: '*',
      }),
    })
  );
  console.log(Colors.green(`  ✓ SUPER_ADMIN role assignment created (id: ${roleAssignmentId})`));
}

console.log(Colors.green(`\n  Done — ${email} is now a SUPER_ADMIN on ${env}\n`));
