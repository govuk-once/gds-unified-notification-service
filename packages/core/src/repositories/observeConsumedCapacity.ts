import { MetricUnit } from '@aws-lambda-powertools/metrics';
import { ConsumedCapacity } from '@aws-sdk/client-dynamodb';
import { MetricsLabels, ObservabilityService } from '@common/services';

/**
 * Awaits a DynamoDB call and, when it reports consumed capacity, emits read and write capacity metrics and logs the
 * usage under the given label. Shared by the repositories and the transaction service.
 */
export const observeConsumedCapacity = async <
  ObservableDynamoDBPromise extends { ConsumedCapacity?: ConsumedCapacity | ConsumedCapacity[] },
>(
  observability: ObservabilityService,
  label: string,
  promise: Promise<ObservableDynamoDBPromise>
): Promise<ObservableDynamoDBPromise> => {
  const result = await promise;
  if (result.ConsumedCapacity) {
    for (const consumedCapacity of Array.isArray(result.ConsumedCapacity)
      ? result.ConsumedCapacity
      : [result.ConsumedCapacity]) {
      const cu = consumedCapacity.CapacityUnits ?? 0;
      const rcu = consumedCapacity.ReadCapacityUnits ?? 0;
      const wcu = consumedCapacity.WriteCapacityUnits ?? 0;
      const gsi = consumedCapacity.GlobalSecondaryIndexes ?? {};
      const lsi = consumedCapacity.LocalSecondaryIndexes ?? {};
      const table = consumedCapacity.TableName ?? {};

      observability.metrics.addMetric(MetricsLabels.DYNAMODB_CONSUMED_READ_CAPACITY_UNITS, MetricUnit.Count, rcu);
      observability.metrics.addMetric(MetricsLabels.DYNAMODB_CONSUMED_WRITE_CAPACITY_UNITS, MetricUnit.Count, wcu);
      observability.logger.info('Dynamodb Usage', { label, table, cu, rcu, wcu, gsi, lsi });
    }
  }
  return result;
};
