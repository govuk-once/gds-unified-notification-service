import { EnvVars } from '@infra/cdk/config';
import { Dashboard, LogQueryVisualizationType, LogQueryWidget } from 'aws-cdk-lib/aws-cloudwatch';
import { Construct } from 'constructs';

export interface UNSFlexGroupsTravelActionsProps {
  modifyGroupsLogGroupName: string;
}

export class UNSFlexGroupsTravelActions extends Construct {
  constructor(scope: Construct, id: string, config: EnvVars, props: UNSFlexGroupsTravelActionsProps) {
    super(scope, id);

    const travelActionsBarWidget = new LogQueryWidget({
      title: 'Travel Actions by Inferred Action & Country',
      width: 12,
      height: 8,
      region: config.region,
      view: LogQueryVisualizationType.BAR,
      logGroupNames: [props.modifyGroupsLogGroupName],
      queryLines: [
        'fields @timestamp, @message, jsonParse(@message) as json_message',
        'filter message = "Joining groups" OR message == "Leaving groups"',
        'fields @timestamp, @message, message, pushID, json_message.groupsToLeave as leavesArray, json_message.groupsToJoin as joinsArray',
        'unnest joinsArray into joins',
        'unnest leavesArray into leaves',
        'fields if(isPresent(joins), "JOIN", "LEAVE") as Action',
        'fields if(isPresent(joins), concat(joins.Namespace,"/",joins.Group,"/",joins.Subgroup), concat(leaves.Namespace,"/",leaves.Group,"/",leaves.Subgroup)) as Group',
        'sort @timestamp desc',
        'filter Group != "//"',
        'fields split(Group, "/") as GroupParts',
        '| filter GroupParts[0] = "travel"',
        'fields GroupParts[1] as Country, if(GroupParts[2] = \'none\', "MESSAGE_CENTER", "PUSH_AND_MESSAGE_CENTER") as PN',
        'stats earliest(@timestamp) as timestamp, values(Group) as Groups, values(Action) as Actions, count(Action) as ActionN, count_distinct(Action) as ActionDistinctN, latest(PN) as TARGET by function_request_id, pushID, Country',
        'fields if(ActionN = ActionDistinctN AND ActionN = 2, concat("TOGGLE_TO_", TARGET), Actions) as InferredAction',
        'stats count(*) as TravelActions by InferredAction, Country',
        'limit 10000',
      ],
    });

    const travelActionsByCountryWidget = new LogQueryWidget({
      title: 'Travel Actions by Country',
      width: 12,
      height: 8,
      region: config.region,
      view: LogQueryVisualizationType.BAR,
      logGroupNames: [props.modifyGroupsLogGroupName],
      queryLines: [
        'fields @timestamp, @message, jsonParse(@message) as json_message',
        'filter message = "Joining groups" OR message == "Leaving groups"',
        'fields @timestamp, @message, message, pushID, json_message.groupsToLeave as leavesArray, json_message.groupsToJoin as joinsArray',
        'unnest joinsArray into joins',
        'unnest leavesArray into leaves',
        'fields if(isPresent(joins), "JOIN", "LEAVE") as Action',
        'fields if(isPresent(joins), concat(joins.Namespace,"/",joins.Group,"/",joins.Subgroup), concat(leaves.Namespace,"/",leaves.Group,"/",leaves.Subgroup)) as Group',
        'sort @timestamp desc',
        'filter Group != "//"',
        'fields split(Group, "/") as GroupParts',
        'fields concat(toupper(substr(GroupParts[1], 0, 1)), tolower(substr(GroupParts[1], 1))) as Country, if(GroupParts[2] = \'none\', "MESSAGE_CENTER", "PUSH_AND_MESSAGE_CENTER") as PN',
        'filter GroupParts[0] = "travel"',
        'stats earliest(@timestamp) as timestamp, values(Group) as Groups, values(Action) as Actions, count(Action) as ActionN, count_distinct(Action) as ActionDistinctN, latest(PN) as TARGET by function_request_id, pushID, Country',
        'fields if(ActionN = ActionDistinctN AND ActionN = 2, concat("TOGGLE_TO_", TARGET), Actions) as InferredAction',
        'stats sum(InferredAction = "TOGGLE_TO_PUSH_AND_MESSAGE_CENTER") as `Toggled Push & Message Center`, sum(InferredAction = "TOGGLE_TO_MESSAGE_CENTER") as `Toggled Message Center Only`, sum(InferredAction = "JOIN") as `Follow`, sum(InferredAction = "LEAVE") as `Unfollow` by Country',
        'limit 10000',
      ],
    });

    const groupsAPICalls = new LogQueryWidget({
      title: 'Travel Actions by Inferred Action & Country',
      width: 12,
      height: 8,
      region: config.region,
      view: LogQueryVisualizationType.BAR,
      logGroupNames: [props.modifyGroupsLogGroupName],
      queryLines: [
        'SOURCE logGroups(namePrefix: [], class: "STANDARD") START=-1h END=0s |',
        'fields @timestamp, @message',
        '| sort @timestamp desc',
        '| limit 10000',
        '| filter resourcePath = "/v1/groups"',
        '| display requestTime, concat( httpMethod, " ", resourcePath) as operation, status',
        '| stats count(*) as Requests by operation, status',
      ],
    });

    const dashboard = new Dashboard(this, 'dashboard', {
      dashboardName: config.utils.namingHelper(id),
    });

    dashboard.addWidgets(travelActionsBarWidget, travelActionsByCountryWidget);
    dashboard.addWidgets(groupsAPICalls);
  }
}
