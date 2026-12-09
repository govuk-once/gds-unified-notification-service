import { EnvVars } from '@infra/cdk/config';
import { Stack } from 'aws-cdk-lib';
import { Dashboard, LogQueryWidget } from 'aws-cdk-lib/aws-cloudwatch';
import { Construct } from 'constructs';

export interface UNSAnalyticsExportProps {
  analyticsExportLogGroupName: string;
}

export class UNSAnalyticsExport extends Construct {
  constructor(scope: Construct, id: string, config: EnvVars, props: UNSAnalyticsExportProps) {
    super(scope, id);

    const logGroupArn = `arn:aws:logs:${config.region}:${Stack.of(this).account}:log-group:${props.analyticsExportLogGroupName}`;

    const analyticsExportWidget = new LogQueryWidget({
      title: 'Analytics Export Events',
      width: 24,
      height: 15,
      region: config.region,
      logGroupNames: [props.analyticsExportLogGroupName],
      queryLines: [
        `fields @timestamp, concat(@timestamp, @message) as row`,
        `parse row csv as Timestamp,EventID,EventTimestamp,OrganisationID,DepartmentID,NotificationID,CampaignID,EventStatus`,
        `sort @timestamp desc`,
        `display @timestamp,EventID,EventTimestamp,OrganisationID,DepartmentID,NotificationID,CampaignID,EventStatus`,
        `limit 10000`,
      ],
    });

    const dashboard = new Dashboard(this, 'dashboard', {
      dashboardName: config.utils.namingHelper(id),
    });

    dashboard.addWidgets(analyticsExportWidget);
  }
}
