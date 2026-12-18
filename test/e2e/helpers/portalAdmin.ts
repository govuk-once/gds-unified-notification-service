import { DeleteItemCommand, DynamoDBClient, PutItemCommand, QueryCommand } from '@aws-sdk/client-dynamodb';
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb';
import { randomUUID } from 'node:crypto';

export interface TableConfig {
  name: string;
  hashKey: string;
  rangeKey?: string | null;
}

export interface PortalAdminConfig {
  usersTable: TableConfig;
  rolesTable: TableConfig;
  dynamo: DynamoDBClient;
}

const deleteAllRoleAssignments = async (sub: string, config: PortalAdminConfig): Promise<void> => {
  const { Items = [] } = await config.dynamo.send(
    new QueryCommand({
      TableName: config.rolesTable.name,
      KeyConditionExpression: `${config.rolesTable.hashKey} = :userId`,
      ExpressionAttributeValues: marshall({ ':userId': sub }),
    })
  );

  await Promise.all(
    Items.map((item) => {
      const record = unmarshall(item);
      return config.dynamo.send(
        new DeleteItemCommand({
          TableName: config.rolesTable.name,
          Key: marshall({
            [config.rolesTable.hashKey]: record[config.rolesTable.hashKey] as string,
            [config.rolesTable.rangeKey ?? 'roleAssignmentId']: record[
              config.rolesTable.rangeKey ?? 'roleAssignmentId'
            ] as string,
          }),
        })
      );
    })
  );
};

export const seedSuperAdmin = async (sub: string, email: string, config: PortalAdminConfig): Promise<void> => {
  await config.dynamo.send(
    new PutItemCommand({
      TableName: config.usersTable.name,
      Item: marshall({ [config.usersTable.hashKey]: sub, email, isActive: true }),
    })
  );

  await deleteAllRoleAssignments(sub, config);

  await config.dynamo.send(
    new PutItemCommand({
      TableName: config.rolesTable.name,
      Item: marshall({
        [config.rolesTable.hashKey]: sub,
        [config.rolesTable.rangeKey ?? 'roleAssignmentId']: randomUUID(),
        roleName: 'SUPER_ADMIN',
        scope: '*',
      }),
    })
  );
};

export const seedInactiveUser = async (sub: string, email: string, config: PortalAdminConfig): Promise<void> => {
  await config.dynamo.send(
    new PutItemCommand({
      TableName: config.usersTable.name,
      Item: marshall({ [config.usersTable.hashKey]: sub, email, isActive: false }),
    })
  );

  await deleteAllRoleAssignments(sub, config);
};

export const clearAdminUser = async (sub: string, config: PortalAdminConfig): Promise<void> => {
  await config.dynamo.send(
    new DeleteItemCommand({
      TableName: config.usersTable.name,
      Key: marshall({ [config.usersTable.hashKey]: sub }),
    })
  );

  await deleteAllRoleAssignments(sub, config);
};
