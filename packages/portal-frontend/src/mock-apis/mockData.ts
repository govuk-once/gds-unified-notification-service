// Seed data for every stub endpoint, deliberately matching the FigCraft/Claude.ai wireframes' own
// example content verbatim (same org names, users, certificate IDs, audit entries) so screens built
// against this stub look identical to the designs. IDs are readable mock slugs, not real UUIDs —
// fine for a stub; swap for real ones (or let the backend mint them) once this talks to a real API.
import type {
  AuditEvent,
  Certificate,
  Organisation,
  RoleAssignment,
  User,
} from './types';

export const organisations: Organisation[] = [
  {
    OrganisationID: 'DVLA',
    DisplayName: 'Driver and Vehicle Licensing Agency',
    Status: 'LIVE',
    AdminStatus: 'ACTIVE',
    OrganisationConfig: {
      MessageRetention: { Allowed: true, Min: 2, Max: 30 },
      Channels: ['PUSH_NOTIFICATION_AND_MESSAGE_CENTRE'],
      DeeplinkAllowList: [{ protocol: 'govuk:' }],
    },
    NextCertificateExpiry: '2026-11-22T00:00:00.000Z',
  },
  {
    OrganisationID: 'DVSA',
    DisplayName: 'Driver and Vehicle Standards Agency',
    Status: 'LIVE',
    AdminStatus: 'ACTIVE',
    OrganisationConfig: {
      MessageRetention: { Allowed: true, Min: 2, Max: 30 },
      Channels: ['PUSH_NOTIFICATION_AND_MESSAGE_CENTRE'],
      DeeplinkAllowList: [{ protocol: 'govuk:' }],
    },
    NextCertificateExpiry: '2026-12-04T00:00:00.000Z',
  },
  {
    OrganisationID: 'EventsAggregator',
    DisplayName: 'Events Aggregator',
    Status: 'LIVE',
    AdminStatus: 'ACTIVE',
    OrganisationConfig: {
      MessageRetention: { Allowed: false },
      Channels: ['PUSH_NOTIFICATION_AND_MESSAGE_CENTRE', 'MESSAGE_CENTRE_ONLY'],
      DeeplinkAllowList: [],
    },
    NextCertificateExpiry: '2026-11-22T00:00:00.000Z',
  },
  {
    OrganisationID: 'HMRC',
    DisplayName: 'HM Revenue & Customs',
    Status: 'ONBOARDING',
    AdminStatus: 'INACTIVE',
    OrganisationConfig: {
      MessageRetention: { Allowed: false },
      Channels: [],
      DeeplinkAllowList: [],
    },
  },
  {
    OrganisationID: 'DfE',
    DisplayName: 'Department for Education',
    Status: 'ONBOARDING',
    AdminStatus: 'INACTIVE',
    OrganisationConfig: {
      MessageRetention: { Allowed: false },
      Channels: [],
      DeeplinkAllowList: [],
    },
  },
];

export const users: User[] = [
  {
    UserID: 'usr-alex-morgan',
    CognitoSub: 'cde456',
    Email: 'alex.morgan@digital.cabinet-office.gov.uk',
    GivenName: 'Alex',
    FamilyName: 'Morgan',
    Status: 'ACTIVE',
    MfaConfigured: true,
    CreatedAt: '2026-11-03T09:01:32.000Z',
    LastSeenAt: '2026-11-29T09:31:02.000Z',
  },
  {
    UserID: 'usr-priya-shah',
    CognitoSub: 'fgh789',
    Email: 'priya.shah@dvla.gov.uk',
    GivenName: 'Priya',
    FamilyName: 'Shah',
    Status: 'ACTIVE',
    MfaConfigured: true,
    CreatedAt: '2026-11-03T09:01:32.000Z',
    LastSeenAt: '2026-11-28T16:02:11.000Z',
  },
  {
    UserID: 'usr-tom-roberts',
    Email: 'tom.roberts@dvsa.gov.uk',
    GivenName: 'Tom',
    FamilyName: 'Roberts',
    Status: 'INVITED',
    MfaConfigured: false,
    CreatedAt: '2026-11-13T10:12:00.000Z',
    InvitationSentAt: '2026-11-13T10:12:00.000Z',
    InvitationExpiresAt: '2026-11-14T10:12:00.000Z',
  },
  {
    UserID: 'usr-sam-okafor',
    Email: 'sam.okafor@fcdo.gov.uk',
    GivenName: 'Sam',
    FamilyName: 'Okafor',
    Status: 'ACTIVE',
    MfaConfigured: true,
    CreatedAt: '2026-10-01T09:00:00.000Z',
    LastSeenAt: '2026-11-03T00:00:00.000Z',
  },
  {
    UserID: 'usr-jordan-lee',
    Email: 'jordan.lee@digital.cabinet-office.gov.uk',
    GivenName: 'Jordan',
    FamilyName: 'Lee',
    Status: 'ACTIVE',
    MfaConfigured: true,
    CreatedAt: '2026-09-01T09:00:00.000Z',
    LastSeenAt: '2026-11-12T00:00:00.000Z',
  },
  {
    UserID: 'usr-hannah-wright',
    Email: 'hannah.wright@education.gov.uk',
    GivenName: 'Hannah',
    FamilyName: 'Wright',
    Status: 'INVITATION_EXPIRED',
    MfaConfigured: false,
    CreatedAt: '2026-11-10T10:00:00.000Z',
    InvitationSentAt: '2026-11-10T10:00:00.000Z',
    InvitationExpiresAt: '2026-11-11T10:00:00.000Z',
  },
  {
    UserID: 'usr-chris-patel',
    Email: 'chris.patel@dvla.gov.uk',
    GivenName: 'Chris',
    FamilyName: 'Patel',
    Status: 'DISABLED',
    MfaConfigured: true,
    CreatedAt: '2026-06-01T09:00:00.000Z',
    LastSeenAt: '2026-09-02T00:00:00.000Z',
  },
];

export const roleAssignments: RoleAssignment[] = [
  { RoleAssignmentID: 'role-1', UserID: 'usr-alex-morgan', Role: 'SuperAdmin', Scope: '*', CreatedAt: '2026-11-03T09:01:32.000Z' },
  { RoleAssignmentID: 'role-2', UserID: 'usr-priya-shah', Role: 'Admin', Scope: 'DVLA', CreatedAt: '2026-11-03T09:01:32.000Z' },
  { RoleAssignmentID: 'role-3', UserID: 'usr-priya-shah', Role: 'Admin', Scope: 'DVSA', CreatedAt: '2026-11-03T09:01:32.000Z' },
  { RoleAssignmentID: 'role-4', UserID: 'usr-tom-roberts', Role: 'Admin', Scope: 'DVSA', CreatedAt: '2026-11-13T10:12:00.000Z' },
  { RoleAssignmentID: 'role-5', UserID: 'usr-sam-okafor', Role: 'Admin', Scope: 'EventsAggregator', CreatedAt: '2026-10-01T09:00:00.000Z' },
  { RoleAssignmentID: 'role-6', UserID: 'usr-jordan-lee', Role: 'SuperAdmin', Scope: '*', CreatedAt: '2026-09-01T09:00:00.000Z' },
  { RoleAssignmentID: 'role-7', UserID: 'usr-hannah-wright', Role: 'Admin', Scope: 'DfE', CreatedAt: '2026-11-10T10:00:00.000Z' },
  { RoleAssignmentID: 'role-8', UserID: 'usr-chris-patel', Role: 'Admin', Scope: 'DVLA', CreatedAt: '2026-06-01T09:00:00.000Z' },
];

export const certificates: Certificate[] = [
  {
    CertificateID: 'dvla.2026-11-13.2027-02-13',
    OrganisationID: 'DVLA',
    ValidFrom: '2026-11-13T00:00:00.000Z',
    ExpiresAt: '2027-02-13T00:00:00.000Z',
    Status: 'ACTIVE',
    GeneratedBy: 'usr-priya-shah',
  },
  {
    CertificateID: 'dvla.2026-08-22.2026-11-22',
    OrganisationID: 'DVLA',
    ValidFrom: '2026-08-22T00:00:00.000Z',
    ExpiresAt: '2026-11-22T00:00:00.000Z',
    Status: 'EXPIRING_SOON',
    GeneratedBy: 'usr-chris-patel',
  },
  {
    CertificateID: 'dvla.2026-08-13.2026-11-13',
    OrganisationID: 'DVLA',
    ValidFrom: '2026-08-13T00:00:00.000Z',
    ExpiresAt: '2026-11-13T00:00:00.000Z',
    Status: 'REVOKED',
    GeneratedBy: 'usr-priya-shah',
    RevokedAt: '2026-11-12T14:47:55.000Z',
    RevokedReason: 'replaced by new certificate',
  },
  {
    CertificateID: 'dvla.2026-05-22.2026-08-22',
    OrganisationID: 'DVLA',
    ValidFrom: '2026-05-22T00:00:00.000Z',
    ExpiresAt: '2026-08-22T00:00:00.000Z',
    Status: 'EXPIRED',
    GeneratedBy: 'usr-priya-shah',
  },
];

export const auditEvents: AuditEvent[] = [
  { AuditEventID: 'evt-1', Timestamp: '2026-11-13T09:31:04.000Z', EventType: 'USER_INVITED', UserID: 'usr-alex-morgan', UserDisplayName: 'Alex Morgan', OrganisationID: 'DVSA', Details: 'tom.roberts@dvsa.gov.uk as admin' },
  { AuditEventID: 'evt-2', Timestamp: '2026-11-13T09:12:40.000Z', EventType: 'CERTIFICATE_GENERATED', UserID: 'usr-priya-shah', UserDisplayName: 'Priya Shah', OrganisationID: 'DVLA', Details: 'dvla.2026-11-13.2027-02-13' },
  { AuditEventID: 'evt-3', Timestamp: '2026-11-12T15:03:11.000Z', EventType: 'ACCESS_REMOVED', UserID: 'usr-alex-morgan', UserDisplayName: 'Alex Morgan', OrganisationID: 'DVSA', Details: 'Chris Patel' },
  { AuditEventID: 'evt-4', Timestamp: '2026-11-12T14:47:55.000Z', EventType: 'CERTIFICATE_REVOKED', UserID: 'usr-priya-shah', UserDisplayName: 'Priya Shah', OrganisationID: 'DVLA', Details: 'dvla.2026-08-13.2026-11-13 · Reason: replaced by new certificate' },
  { AuditEventID: 'evt-5', Timestamp: '2026-11-12T11:20:02.000Z', EventType: 'ACCESS_GIVEN', UserID: 'usr-jordan-lee', UserDisplayName: 'Jordan Lee', OrganisationID: 'EventsAggregator', Details: 'Sam Okafor as admin' },
  { AuditEventID: 'evt-6', Timestamp: '2026-11-11T16:20:37.000Z', EventType: 'ORGANISATION_CREATED', UserID: 'usr-jordan-lee', UserDisplayName: 'Jordan Lee', OrganisationID: 'DfE', Details: 'Department for Education' },
  { AuditEventID: 'evt-7', Timestamp: '2026-11-11T10:15:00.000Z', EventType: 'MFA_RESET', UserID: 'usr-alex-morgan', UserDisplayName: 'Alex Morgan', Details: 'Hannah Wright' },
  { AuditEventID: 'evt-8', Timestamp: '2026-11-10T08:02:19.000Z', EventType: 'SIGN_IN', UserID: 'usr-unknown', UserDisplayName: 'Unknown', Details: 'c.patel@dvla.gov.uk – account disabled' },
];
