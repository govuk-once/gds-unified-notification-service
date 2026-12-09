// Stub for the Audit tag: getAuditEvents, exportAuditEvents, getOrganisationAuditEvents.
import { auditEvents } from './mockData';
import { paginate, stubCall } from './stubClient';
import type { AuditEvent, AuditEventType, Paginated, PaginationParams } from './types';

export interface AuditEventFilters extends PaginationParams {
  from?: string;
  to?: string;
  user?: string;
  eventType?: AuditEventType[];
  organisationId?: string;
}

const applyFilters = (events: AuditEvent[], filters: AuditEventFilters): AuditEvent[] => {
  let filtered = events;
  if (filters.from) {
    const from = new Date(filters.from).getTime();
    filtered = filtered.filter((e) => new Date(e.Timestamp).getTime() >= from);
  }
  if (filters.to) {
    const to = new Date(filters.to).getTime() + 24 * 60 * 60 * 1000 - 1;
    filtered = filtered.filter((e) => new Date(e.Timestamp).getTime() <= to);
  }
  if (filters.user) {
    const q = filters.user.toLowerCase();
    filtered = filtered.filter((e) => e.UserDisplayName?.toLowerCase().includes(q));
  }
  if (filters.eventType?.length) {
    const types = new Set(filters.eventType);
    filtered = filtered.filter((e) => types.has(e.EventType));
  }
  if (filters.organisationId) {
    filtered = filtered.filter((e) => e.OrganisationID === filters.organisationId);
  }
  return filtered;
};

export const getAuditEvents = (filters: AuditEventFilters = {}, signal?: AbortSignal): Promise<Paginated<AuditEvent>> =>
  stubCall(() => {
    const sorted = [...auditEvents].sort((a, b) => b.Timestamp.localeCompare(a.Timestamp));
    return paginate(applyFilters(sorted, filters), filters);
  }, signal);

export const getOrganisationAuditEvents = (
  orgId: string,
  filters: AuditEventFilters = {},
  signal?: AbortSignal
): Promise<Paginated<AuditEvent>> =>
  stubCall(() => {
    const sorted = auditEvents
      .filter((e) => e.OrganisationID === orgId)
      .sort((a, b) => b.Timestamp.localeCompare(a.Timestamp));
    return paginate(applyFilters(sorted, filters), filters);
  }, signal);

const toCsvRow = (values: (string | undefined)[]): string =>
  values.map((v) => `"${(v ?? '').replaceAll('"', '""')}"`).join(',');

export const exportAuditEvents = (filters: AuditEventFilters = {}, signal?: AbortSignal): Promise<string> =>
  stubCall(() => {
    const sorted = [...auditEvents].sort((a, b) => b.Timestamp.localeCompare(a.Timestamp));
    const rows = applyFilters(sorted, filters);
    const header = toCsvRow(['Timestamp', 'EventType', 'User', 'Organisation', 'Details']);
    const body = rows.map((e) => toCsvRow([e.Timestamp, e.EventType, e.UserDisplayName, e.OrganisationID, e.Details]));
    return [header, ...body].join('\n');
  }, signal);
