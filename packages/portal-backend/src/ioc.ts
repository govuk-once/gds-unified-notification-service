import { ioc, iocGetConfigurationService, iocGetDynamoClient, iocGetObservabilityService, Mode } from '@common';
import { AdminPermissionsDynamoRepository } from '@portal-backend/repositories/adminPermissionsDynamoRepository';

export const iocGetAdminPermissionsRepository = ioc(
  'AdminPermissionsDynamoRepository',
  Mode.TIMEBOUND_SINGLETON,
  async () =>
    await AdminPermissionsDynamoRepository.create(
      iocGetConfigurationService(),
      iocGetObservabilityService(),
      iocGetDynamoClient()
    )
);
