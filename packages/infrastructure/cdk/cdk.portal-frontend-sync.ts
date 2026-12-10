import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { config, fromSSM } from './config';
import SSMParameters from '@shared/ssmParameter';

const dist = resolve(import.meta.dirname, '../../../dist/portal-frontend');
const { namespace } = config;

const [bucketName, distributionId, cognitoDomain, clientId] = await Promise.all([
  fromSSM(`/${namespace}/${SSMParameters.Portal.Frontend.BucketName.Path}`),
  fromSSM(`/${namespace}/${SSMParameters.Portal.CloudFront.DistributionId.Path}`),
  fromSSM(`/${namespace}/${SSMParameters.Portal.Cognito.Domain.Path}`),
  fromSSM(`/${namespace}/${SSMParameters.Portal.Cognito.UserPoolClientId.Path}`),
]);

// Generate auth-config.json into the dist root so it's picked up by the s3 sync below.
// The browser fetches this once per session to bootstrap the PKCE auth flow.
writeFileSync(join(dist, 'auth-config.json'), JSON.stringify({ cognitoDomain, clientId }));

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
