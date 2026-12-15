import { ReturnConsumedCapacity } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { DynamoDB } from '@aws-sdk/client-dynamodb';
import { DynamodbRepository } from '@common/repositories/dynamodbRepository';
import { IDynamoAttributes, IDynamoAttributesSchema } from '@common/repositories/interfaces';
import { ConfigurationService, ObservabilityService } from '@common/services';
import { ParsingFailedError } from '@common/models/Errors/InternalServerError';
import SSMParameters from '@shared/ssmParameter';
import {
  AdminUserWithRoles,
  IAdminRoleAssignmentSchema,
  IAdminUserSchema,
} from '@portal-backend/repositories/interfaces/IAdminPermissionsRecord';

export class AdminPermissionsDynamoRepository extends DynamodbRepository<typeof IAdminUserSchema> {
  protected recordSchema = IAdminUserSchema;

  constructor(
    protected readonly config: ConfigurationService,
    protected readonly observability: ObservabilityService,
    protected readonly client: DynamoDB,
    protected readonly tableAttributes: IDynamoAttributes,
    protected readonly roleAssignmentsTableAttributes: IDynamoAttributes
  ) {
    super(config, observability, client, tableAttributes);
  }

  static async create(
    config: ConfigurationService,
    observability: ObservabilityService,
    client: DynamoDB
  ): Promise<AdminPermissionsDynamoRepository> {
    const [usersTableAttributes, roleAssignmentsTableAttributes] = await Promise.all([
      config.getParameter(SSMParameters.Portal.Admin.UsersTable.Attributes, IDynamoAttributesSchema),
      config.getParameter(SSMParameters.Portal.Admin.RoleAssignmentsTable.Attributes, IDynamoAttributesSchema),
    ]);

    return new AdminPermissionsDynamoRepository(
      config,
      observability,
      client,
      usersTableAttributes,
      roleAssignmentsTableAttributes
    );
  }

  public async getUserWithRoles(userId: string): Promise<AdminUserWithRoles | null> {
    this.observability.logger.info('Fetching admin user with roles', { userId });

    const [userResult, rolesResult] = await Promise.all([
      this.observeCapacity(
        'getUserWithRoles:user',
        this.client.getItem({
          TableName: this.tableAttributes.name,
          Key: marshall({ [this.tableAttributes.hashKey]: userId }),
          ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
        })
      ),
      this.observeCapacity(
        'getUserWithRoles:roles',
        this.client.query({
          TableName: this.roleAssignmentsTableAttributes.name,
          KeyConditionExpression: `${this.roleAssignmentsTableAttributes.hashKey} = :userId`,
          ExpressionAttributeValues: marshall({ ':userId': userId }),
          ReturnConsumedCapacity: ReturnConsumedCapacity.TOTAL,
        })
      ),
    ]);

    if (!userResult.Item) {
      return null;
    }

    const userParsed = IAdminUserSchema.safeParse(unmarshall(userResult.Item));
    if (!userParsed.success) {
      this.observability.logger.error('Failed to parse admin user record', {
        tableName: this.tableAttributes.name,
        errors: userParsed.error.issues,
      });
      throw new ParsingFailedError([`Failed to parse admin user record`]);
    }

    const roles = (rolesResult.Items ?? []).flatMap((item) => {
      const parsed = IAdminRoleAssignmentSchema.safeParse(unmarshall(item));
      if (!parsed.success) {
        this.observability.logger.warn('Skipping unparseable role assignment', {
          tableName: this.roleAssignmentsTableAttributes.name,
        });
        return [];
      }
      return [{ roleName: parsed.data.roleName, scope: parsed.data.scope }];
    });

    return {
      isActive: userParsed.data.isActive,
      email: userParsed.data.email,
      roles,
    };
  }
}
