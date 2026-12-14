// Barrel export — import { getUsers, getOrganisations, ... } from '@portal-frontend/api'.
// Every function here is a stub: no network call is made (see stubClient.ts). Each one's signature
// matches its operationId in docs/portal/openapi.yml, so swapping in real `fetch` calls later is a
// change to this directory only — page/component code never needs to know the difference.
export * from './types';
export * from './session';
export * from './organisations';
export * from './users';
export * from './permissions';
export * from './certificates';
export * from './stats';
export * from './audit';
