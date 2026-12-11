// Stub for the Organisations tag in docs/portal/openapi.yml: getOrganisations, createOrganisation,
// getOrganisationByID, updateOrganisationByID. Mutations write back into the in-memory mockData
// array, so a page built against this feels interactive across the lifetime of one dev session
// (a reload resets it — there's no persistence, this is a stub).
import { organisations } from './mockData';
import { badRequest, conflict, notFound, paginate, stubCall } from './stubClient';
import type {
  Organisation,
  OrganisationCreateRequest,
  OrganisationUpdateRequest,
  Paginated,
  PaginationParams,
} from './types';

export const getOrganisations = (
  params: PaginationParams = {},
  signal?: AbortSignal
): Promise<Paginated<Organisation>> => stubCall(() => paginate(organisations, params), signal);

export const getOrganisationByID = (orgId: string, signal?: AbortSignal): Promise<Organisation> =>
  stubCall(() => organisations.find((o) => o.OrganisationID === orgId) ?? notFound('Organisation', orgId), signal);

const ORG_ID_PATTERN = /^[a-zA-Z0-9]{2,20}$/;

export const createOrganisation = (body: OrganisationCreateRequest, signal?: AbortSignal): Promise<Organisation> =>
  stubCall(() => {
    if (!ORG_ID_PATTERN.test(body.OrganisationID)) {
      badRequest(['OrganisationID must be 2-20 letters/numbers, no spaces']);
    }
    if (organisations.some((o) => o.OrganisationID.toLowerCase() === body.OrganisationID.toLowerCase())) {
      conflict(`Organisation ID '${body.OrganisationID}' is already taken`);
    }
    const created: Organisation = {
      OrganisationID: body.OrganisationID,
      DisplayName: body.DisplayName,
      Status: 'ONBOARDING',
      AdminStatus: 'INACTIVE',
      OrganisationConfig: {
        MessageRetention: { Allowed: false },
        Channels: [],
        DeeplinkAllowList: [],
      },
    };
    organisations.push(created);
    return created;
  }, signal);

export const updateOrganisationByID = (
  orgId: string,
  body: OrganisationUpdateRequest,
  signal?: AbortSignal
): Promise<Organisation> =>
  stubCall(() => {
    const existing = organisations.find((o) => o.OrganisationID === orgId) ?? notFound('Organisation', orgId);
    if (body.DisplayName !== undefined) {
      existing.DisplayName = body.DisplayName;
    }
    if (body.OrganisationConfig !== undefined) {
      existing.OrganisationConfig = { ...existing.OrganisationConfig, ...body.OrganisationConfig };
    }
    return existing;
  }, signal);
