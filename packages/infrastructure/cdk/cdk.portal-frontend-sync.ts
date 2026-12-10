import { execSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, fromSSM } from './config';
import SSMParameters from '@shared/ssmParameter';

const root = resolve(import.meta.dirname, '../../..');
const dist = resolve(root, 'dist/portal-frontend');
const { namespace } = config;

const [bucketName, distributionId, cognitoDomain, clientId] = await Promise.all([
  fromSSM(`/${namespace}/${SSMParameters.Portal.Frontend.BucketName.Path}`),
  fromSSM(`/${namespace}/${SSMParameters.Portal.CloudFront.DistributionId.Path}`),
  fromSSM(`/${namespace}/${SSMParameters.Portal.Cognito.Domain.Path}`),
  fromSSM(`/${namespace}/${SSMParameters.Portal.Cognito.UserPoolClientId.Path}`),
]);

if (!cognitoDomain || !clientId) {
  throw new Error('Cognito SSM parameters missing — ensure CDK has been deployed before running frontend:sync');
}

// Build the frontend with Cognito config baked in via esbuild --define.
// Runs in a child process so tsx picks up packages/portal-frontend/tsconfig.json (JSX settings)
// rather than the CDK tsconfig. process.execPath is an absolute path (satisfies S4036); tsx/cli
// is resolved via Node module resolution, not OS PATH.
console.log('Building portal frontend...');
const tsxCli = fileURLToPath(import.meta.resolve('tsx/cli'));
const buildScript = resolve(import.meta.dirname, '../../portal-frontend/build.ts');
const buildResult = spawnSync(process.execPath, [tsxCli, buildScript], {
  stdio: 'inherit',
  cwd: resolve(import.meta.dirname, '../../portal-frontend'),
  env: { ...process.env, COGNITO_DOMAIN: cognitoDomain, CLIENT_ID: clientId },
});
if (buildResult.status !== 0) process.exit(buildResult.status ?? 1);

console.log(`Syncing portal frontend to s3://${bucketName}`);

// Assets first — pages may reference them, so they must be in place before HTML is live
execSync(
  `aws s3 sync "${dist}/assets/" "s3://${bucketName}/assets/" --cache-control "public,max-age=31536000,immutable" --delete`,
  { stdio: 'inherit' }
);

// HTML pages — always revalidate
execSync(`aws s3 sync "${dist}/" "s3://${bucketName}/" --exclude "assets/*" --cache-control "no-cache" --delete`, {
  stdio: 'inherit',
});

console.log(`Invalidating CloudFront cache on ${distributionId}`);

execSync(`aws cloudfront create-invalidation --distribution-id "${distributionId}" --paths "/*"`, {
  stdio: 'inherit',
});
