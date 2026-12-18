import { DynamoDB, Update } from '@aws-sdk/client-dynamodb';
import { NotificationStateEnum } from '@common/models/NotificationStateEnum';
import { DynamodbRepository } from '@common/repositories/dynamodbRepository';
import { IDynamoAttributes, IDynamoAttributesSchema } from '@common/repositories/interfaces';
import { ICampaignRecord, ICampaignRecordSchema } from '@common/repositories/interfaces/ICampaignRecord';
import { ConfigurationService, ObservabilityService } from '@common/services';
import SSMParameters from '@shared/ssmParameter';

export class CampaignsDynamoRepository extends DynamodbRepository<typeof ICampaignRecordSchema> {
  protected recordSchema = ICampaignRecordSchema;

  constructor(
    protected readonly config: ConfigurationService,
    protected readonly observability: ObservabilityService,
    protected readonly client: DynamoDB,
    protected readonly tableAttributes: IDynamoAttributes
  ) {
    super(config, observability, client, tableAttributes);
  }

  static async create(config: ConfigurationService, observability: ObservabilityService, client: DynamoDB) {
    return new CampaignsDynamoRepository(
      config,
      observability,
      client,
      await config.getParameter(SSMParameters.Table.Campaigns.Attributes, IDynamoAttributesSchema)
    );
  }

  public static buildCompositeID(organisationID?: string, departmentID?: string, campaignID?: string): string {
    return [organisationID, departmentID, campaignID].filter(Boolean).join('/');
  }

  /** Builds the update that increments the campaign's counter for the event, for use as one item of a transaction. */
  public buildIncrementCampaignUpdate(
    campaignID: string,
    organisationID: string | undefined,
    departmentID: string | undefined,
    event: NotificationStateEnum
  ): Update {
    const record: ICampaignRecord = {
      CompositeID: CampaignsDynamoRepository.buildCompositeID(organisationID, departmentID, campaignID),
    };
    return this.buildIncrementUpdate(record, event);
  }
}
