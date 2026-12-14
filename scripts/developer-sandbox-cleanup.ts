import {
  CloudWatchLogsClient,
  DeleteLogGroupCommand,
  DescribeLogGroupsCommand,
  type LogGroup,
} from '@aws-sdk/client-cloudwatch-logs';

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

const prNumber = process.argv[2];
if (!prNumber || !/^\d+$/.test(prNumber)) {
  console.error('Usage: tsx scripts/developer-sandbox-cleanup.ts <pr-number>');
  process.exit(1);
}

const client = new CloudWatchLogsClient();

async function cleanupLogGroups(prefixes: string[]) {
  const logGroups: LogGroup[] = [];

  for (const prefix of prefixes) {
    let nextToken: string | undefined;
    do {
      const response = await client.send(new DescribeLogGroupsCommand({ logGroupNamePrefix: prefix, nextToken }));
      if (response.logGroups) {
        logGroups.push(...response.logGroups);
      }
      nextToken = response.nextToken;
    } while (nextToken);
  }

  if (logGroups.length === 0) console.log('No log groups were found');

  const promises = logGroups.map((logGroup) =>
    client.send(new DeleteLogGroupCommand({ logGroupName: logGroup.logGroupName }))
  );
  await Promise.allSettled(promises);
}

await cleanupLogGroups([`/aws/lambda/uns-${prNumber}-`]);
