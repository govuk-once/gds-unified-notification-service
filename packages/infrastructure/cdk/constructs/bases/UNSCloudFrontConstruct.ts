import { EnvVars } from '@infra/cdk/config';
import { UNSAPIGatewayGateway } from '@infra/cdk/constructs/bases/UNSApiGatewayConstruct';
import { Duration } from 'aws-cdk-lib';
import {
  AllowedMethods,
  BehaviorOptions,
  CachePolicy,
  Distribution,
  HeadersFrameOption,
  HeadersReferrerPolicy,
  OriginRequestPolicy,
  PriceClass,
  ResponseHeadersPolicy,
  SecurityPolicyProtocol,
  ViewerProtocolPolicy,
} from 'aws-cdk-lib/aws-cloudfront';
import { RestApiOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import { IKey } from 'aws-cdk-lib/aws-kms';
import { Secret } from 'aws-cdk-lib/aws-secretsmanager';
import * as shield from 'aws-cdk-lib/aws-shield';
import { Construct } from 'constructs';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53targets from 'aws-cdk-lib/aws-route53-targets';

export interface UNSCloudFrontConstructProps {
  readonly name: string[];
  readonly domain: string;
  readonly defaultOrigin: {
    readonly gateway: UNSAPIGatewayGateway;
    readonly stageName?: string;
    readonly pathPattern: string;
  };

  readonly originHeaderSecret: Secret;
  readonly waf?: {
    readonly cloudfrontWebAclArn?: string;
  };
  readonly resources: {
    readonly kms: IKey;
  };
}

export class UNSCloudFrontConstruct extends Construct {
  private readonly name: string[];
  private readonly originHeaderSecret: Secret;
  private behaviorIndex = 0;
  public readonly distribution: Distribution;
  public readonly shieldProtection?: shield.CfnProtection;

  //// =====================================================
  // Domain
  //// =====================================================
  protected domainConfig(config: EnvVars, props: UNSCloudFrontConstructProps) {
    const { namingHelper } = config.utils;
    const rootDomain = config.ssm.hostedZoneName;
    let subdomain: string | null = null;
    if (props.domain) {
      subdomain = config.isPersistentEnv ? props.domain : namingHelper(props.domain);
    }
    const fullDomain = subdomain ? `${subdomain}.${rootDomain}` : null;

    const hostedZone = rootDomain
      ? route53.HostedZone.fromLookup(this, namingHelper(...this.name, 'hostedZone'), {
          domainName: rootDomain,
          privateZone: false,
        })
      : null;

    const certificate = config.ssm.certificateArnCloudfront
      ? acm.Certificate.fromCertificateArn(
          this,
          namingHelper(...this.name, 'global-cert'),
          config.ssm.certificateArnCloudfront
        )
      : undefined;

    return { rootDomain, fullDomain, hostedZone, certificate };
  }
  //// =====================================================
  // Create Route53 entries
  //// =====================================================
  protected constructRoute53Entries(
    config: EnvVars,
    fullDomain: string | null,
    hostedZone: route53.IHostedZone | null,
    distribution: Distribution
  ) {
    if (fullDomain && hostedZone) {
      // Create a Route53 A record for the CloudFront distribution
      new route53.ARecord(this, config.utils.namingHelper(...this.name, 'domain'), {
        zone: hostedZone,
        recordName: fullDomain,
        target: route53.RecordTarget.fromAlias(new route53targets.CloudFrontTarget(distribution)),
      });
    }
  }

  //// =====================================================
  // Create Header Policies
  //// =====================================================
  protected constructHeaderPolicies(config: EnvVars): Omit<BehaviorOptions, 'origin'> {
    const { namingHelper } = config.utils;
    const index = this.behaviorIndex++;

    // Add browser security headers to every response.
    const responseHeadersPolicy = new ResponseHeadersPolicy(this, `responseHeaderPolicy-${index}`, {
      responseHeadersPolicyName: namingHelper(...this.name, `response-headers-${index}`),
      securityHeadersBehavior: {
        contentSecurityPolicy: { contentSecurityPolicy: 'default-src https:;', override: true },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(365),
          includeSubdomains: true,
          override: true,
        },
      },
    });

    return {
      viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      allowedMethods: AllowedMethods.ALLOW_ALL,
      cachePolicy: CachePolicy.CACHING_DISABLED,
      compress: false,
      smoothStreaming: false,
      originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      responseHeadersPolicy,
    };
  }

  constructor(scope: Construct, config: EnvVars, props: UNSCloudFrontConstructProps) {
    const { constructNamingHelper } = config.utils;
    super(scope, constructNamingHelper(...props.name));
    this.name = props.name;
    this.originHeaderSecret = props.originHeaderSecret;

    // Creates a default behaviour for the CF distribution (Catch All)
    const defaultBehavior: BehaviorOptions = {
      origin: new RestApiOrigin(props.defaultOrigin.gateway.restApi, {
        customHeaders: {
          'x-origin-header': props.originHeaderSecret.secretValueFromJson('token').unsafeUnwrap(),
        },
      }),
      ...this.constructHeaderPolicies(config),
    };

    const { fullDomain, hostedZone, certificate } = this.domainConfig(config, props);

    this.distribution = new Distribution(this, constructNamingHelper(...this.name, 'distribution'), {
      priceClass: PriceClass.PRICE_CLASS_100,
      defaultBehavior,
      certificate,
      domainNames: fullDomain ? [fullDomain] : [],
      webAclId: props.waf?.cloudfrontWebAclArn,
      // CKV_AWS_174: TLS 1.2 required when a custom ACM certificate is configured.
      // Sandboxes without a custom domain/cert cannot set this (CloudFront restriction);
      // those cases are suppressed globally in .checkov.yaml.
      minimumProtocolVersion: certificate ? SecurityPolicyProtocol.TLS_V1_2_2021 : undefined,
      additionalBehaviors: {
        [props.defaultOrigin.pathPattern]: defaultBehavior,
      },
    });

    this.constructRoute53Entries(config, fullDomain, hostedZone, this.distribution);
  }
}
