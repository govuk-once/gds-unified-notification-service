import {
  CloudWatchLogsClient,
  DeleteLogGroupCommand,
  DescribeLogGroupsCommand,
  type LogGroup,
} from '@aws-sdk/client-cloudwatch-logs';
import { DeleteParametersCommand, GetParametersByPathCommand, SSMClient } from '@aws-sdk/client-ssm';
import { config } from '@infra/cdk/config';

if (
  process.env.AWS_ACCESS_KEY_ID == undefined ||
  process.env.AWS_SECRET_ACCESS_KEY == undefined ||
  process.env.AWS_REGION == undefined
) {
  console.log(
    `No AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY present in env vars, please use 'eval $(gds-cli aws {accountName} -e)'`
  );
  process.exit(1);
}

if (!config.isEphemeral) {
  console.log('This environment is not ephemeral.');
  process.exit(0);
}

const cwClient = new CloudWatchLogsClient();
const ssmClient = new SSMClient({ region: config.region });

async function cleanupLogGroups() {
  const prefixes = [`/aws/lambda/${config.prefix}-`];
  const logGroups: LogGroup[] = [];

  for (const prefix of prefixes) {
    let nextToken: string | undefined;
    do {
      const response = await cwClient.send(new DescribeLogGroupsCommand({ logGroupNamePrefix: prefix, nextToken }));
      if (response.logGroups) {
        logGroups.push(...response.logGroups);
      }
      nextToken = response.nextToken;
    } while (nextToken);
  }

  if (logGroups.length === 0) {
    console.log('No orphaned log groups found.');
    return;
  }

  console.log(`Deleting ${logGroups.length} orphaned log groups.`);
  const promises = logGroups.map((logGroup) =>
    cwClient.send(new DeleteLogGroupCommand({ logGroupName: logGroup.logGroupName }))
  );
  await Promise.allSettled(promises);
}

async function cleanupSSMParameters(nextToken?: string) {
  const params = await ssmClient.send(
    new GetParametersByPathCommand({
      Path: `/${config.namespace}/`,
      Recursive: true,
      WithDecryption: true,
      MaxResults: 10,
      NextToken: nextToken,
    })
  );

  if (!params.Parameters || params.Parameters.length === 0) {
    if (!nextToken) console.log('No orphaned SSM parameters found.');
    return;
  }

  const paramsToDelete = params.Parameters.map((p) => p.Name).filter((p) => p !== undefined);
  console.log(`Deleting ${paramsToDelete.length} SSM parameters.`);
  await ssmClient.send(new DeleteParametersCommand({ Names: paramsToDelete }));

  if (params.NextToken) {
    await cleanupSSMParameters(params.NextToken);
  }
}

await cleanupLogGroups();
await cleanupSSMParameters();
