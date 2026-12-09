import { iocGetCampaignsDynamoRepository } from '@common/ioc';
import { NotificationDispatchedStateEnum, NotificationStateEnum } from '@common/models';
import { GetCampaignStatusResponseSchema } from '@common/models/interfaces';

import { FetchErrorResponse } from '@common/services/FetchService';
import { CampaignsDynamoRepository, ICampaignRecord } from '@common/repositories';
import { e2eUUID } from '@test/e2e/helpers/uuid';
import { getNotificationByID } from '@test/e2e/helpers/notification';
import { waitFor } from '@test/e2e/helpers/waitFor';
import CustomWorld from '@test/e2e/support/world';
import { expect } from 'vitest';

export const TEST_ORG_ID = 'UNS';

// Use to generate unique campaignIDs to avoid collision between different scenarios
export const generateTestCampaignID = () => `E2E-CampaignTest-${new Date().toISOString()}-${e2eUUID()}`;

export const createCampaign = async (campaignRecord: ICampaignRecord) => {
  const campaignRepository = await iocGetCampaignsDynamoRepository();
  await campaignRepository.createRecord(campaignRecord);
};

export const deleteCampaign = async (compositeID: string) => {
  const campaignRepository = await iocGetCampaignsDynamoRepository();
  await campaignRepository.deleteRecord(compositeID);
};

/**
 * Polls DynamoDB until the campaign record reaches the expected counts for the given states.
 * Without this, cleanup deletes the record before all the analytics lambda is resolved -> orphan record
 */
export const waitForCampaignInDynamo = async (
  compositeID: string,
  expectedCount: number,
  states: NotificationStateEnum[]
) => {
  const campaignRepository = await iocGetCampaignsDynamoRepository();
  await waitFor(
    async () => {
      const record = await campaignRepository.getRecord(compositeID);
      if (!record) throw new Error(`Campaign ${compositeID} not found in DynamoDB`);
      for (const state of states) {
        const count = record[state] ?? 0;
        if (count < expectedCount) {
          throw new Error(`${state} not ready (${count}/${expectedCount})`);
        }
      }
    },
    28000,
    2000,
    `campaign ${compositeID} in DynamoDB`
  );
};

export const addNotificationStatusAssertions = async (
  world: CustomWorld,
  notificationID: string,
  status: NotificationDispatchedStateEnum
) => {
  const notification = await getNotificationByID(notificationID);
  if (!notification) {
    throw new Error(`Notification ${notificationID} was not found in DynamoDB`);
  }

  // Builds the compositeID using the notification's OrganisationID, DepartmentID, and CampaignID
  const campaignCompositeID = notification.CampaignID
    ? CampaignsDynamoRepository.buildCompositeID(
        notification.OrganisationID,
        notification.DepartmentID,
        notification.CampaignID
      )
    : undefined;

  // Asserts the campaign record and cleans up the campaign
  if (campaignCompositeID) {
    world.assertions.push(() => waitForCampaignInDynamo(campaignCompositeID, 1, [status]));
    world.cleanups.push(async () => {
      await waitForCampaignInDynamo(campaignCompositeID, 1, [status]);
      await deleteCampaign(campaignCompositeID);
    });
  }

  // Asserts the notification record has the expects status in its Events array
  world.assertions.push(async () => {
    await waitFor(
      async () => {
        const persistedNotification = await getNotificationByID(notificationID);
        expect(persistedNotification?.Events.some((event) => event.Event === status)).toBe(true);
      },
      28000,
      2000,
      `notification ${notificationID} to record ${status}`
    );
  });
};

export interface CampaignCheck {
  PROCESSED: number;
  DISPATCHED: number;
}

// Checks campaign status via the PSO API (ElastiCache) for e2e test assertions
export const waitForCampaignStatus = (world: CustomWorld, expectedCounts: CampaignCheck): Promise<void> =>
  waitFor(
    async () => {
      try {
        // Send api request to get the campaign status
        const result = await world.psoAPI.get({ path: `/status/campaign/${world.campaignID}` });
        const campaignStatus = GetCampaignStatusResponseSchema.parse(result.body);
        if (campaignStatus.CampaignID !== world.campaignID) {
          throw new Error(`Campaign status returned ${campaignStatus.CampaignID} instead of ${world.campaignID}`);
        }

        const processingSummary = campaignStatus.ProcessingSummary;
        if (
          processingSummary.PROCESSED !== expectedCounts.PROCESSED ||
          processingSummary.DISPATCHED !== expectedCounts.DISPATCHED
        ) {
          throw new Error(
            `Campaign ${world.campaignID} processing summary did not match expected counts. ` +
              `Expected: ${JSON.stringify(expectedCounts)}; actual: ${JSON.stringify(processingSummary)}`
          );
        }
      } catch (error) {
        if (error instanceof FetchErrorResponse && error.status === 404) {
          throw new Error(
            `Campaign ${world.campaignID} not found yet (404) - retrying - response = ${JSON.stringify(error.body)}`
          );
        }
        throw error;
      }
    },
    28000,
    2000,
    world.path
  );
