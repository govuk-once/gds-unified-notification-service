// Types mirror docs/portal/openapi.yml's components.schemas 1:1 (same names, same PascalCase fields).
// Keep this file in sync by hand until the spec is stable enough to codegen from.

export type Role = 'SuperAdmin' | 'Admin' | 'Reader';

export interface RoleAssignment {
  RoleAssignmentID: string;
  UserID: string;
  Role: Role;
  /** An organisation short code (e.g. `DVLA`), or `*` for every organisation */
  Scope: string;
  CreatedAt: string;
}

export interface RoleAssignmentCreateRequest {
  Role: Role;
  Scope: string;
}

export type UserStatus = 'INVITED' | 'ACTIVE' | 'INVITATION_EXPIRED' | 'DISABLED';

export interface User {
  UserID: string;
  CognitoSub?: string;
  Email: string;
  GivenName: string;
  FamilyName: string;
  Status: UserStatus;
  MfaConfigured?: boolean;
  CreatedAt: string;
  LastSeenAt?: string;
  InvitationSentAt?: string;
  InvitationExpiresAt?: string;
}

export interface CurrentUser extends User {
  RoleAssignments: RoleAssignment[];
}

export interface UserCreateRequest {
  GivenName: string;
  FamilyName: string;
  Email: string;
}

export interface UserUpdateRequest {
  GivenName?: string;
  FamilyName?: string;
}

export type OrganisationStatus = 'ONBOARDING' | 'LIVE';
export type OrganisationAdminStatus = 'ACTIVE' | 'INACTIVE';
export type OrganisationChannel = 'PUSH_NOTIFICATION_AND_MESSAGE_CENTRE' | 'MESSAGE_CENTRE_ONLY';

export interface OrganisationConfig {
  MessageRetention?: {
    Allowed: boolean;
    Min?: number;
    Max?: number;
  };
  Channels?: OrganisationChannel[];
  DeeplinkAllowList?: Array<{ protocol?: string; hostname?: string }>;
}

export interface Organisation {
  OrganisationID: string;
  DisplayName: string;
  Status: OrganisationStatus;
  AdminStatus: OrganisationAdminStatus;
  OrganisationConfig: OrganisationConfig;
  NextCertificateExpiry?: string;
}

export interface OrganisationCreateRequest {
  DisplayName: string;
  OrganisationID: string;
}

export interface OrganisationUpdateRequest {
  DisplayName?: string;
  OrganisationConfig?: OrganisationConfig;
}

export type CertificateStatus = 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED' | 'REVOKED';

export interface Certificate {
  CertificateID: string;
  OrganisationID: string;
  ValidFrom: string;
  ExpiresAt: string;
  Status: CertificateStatus;
  GeneratedBy: string;
  RevokedAt?: string;
  RevokedReason?: string;
}

export interface CertificateCreateResponse extends Certificate {
  DownloadUrl: string;
}

export interface NotificationStatusSummary {
  Received: number;
  DispatchedNotYetRead: number;
  Read: number;
  ValidationFailed: number;
  ProcessingFailed: number;
  DispatchFailed: number;
}

export interface StatsSeriesPoint {
  Timestamp: string;
  Counts: NotificationStatusSummary;
}

export interface PlatformStats {
  Totals: NotificationStatusSummary;
  ReadInMessageCentrePercent: number;
  MedianReceivedToDispatchedSeconds: number;
  Series: StatsSeriesPoint[];
  RejectedRequests: {
    RefusedAtMtls: number;
    BlockedByWaf: number;
  };
  ByOrganisation: Array<{
    OrganisationID: string;
    DisplayName: string;
    Counts: NotificationStatusSummary;
    FailureRate: number;
  }>;
}

export interface OrganisationStats {
  Totals: NotificationStatusSummary;
  ReadInMessageCentrePercent: number;
  Series: StatsSeriesPoint[];
}

export interface QueueStats {
  Queues: Array<{
    Name: 'Processing' | 'GroupProcessing' | 'Dispatch' | 'Analytics';
    Waiting: number;
    InProgress: number;
    DeadLetter: number;
    OldestMessageAgeSeconds: number;
  }>;
}

export type AuditEventType =
  | 'SIGN_IN'
  | 'MFA_RESET'
  | 'USER_INVITED'
  | 'USER_UPDATED'
  | 'USER_DISABLED'
  | 'ACCESS_GIVEN'
  | 'ACCESS_REMOVED'
  | 'ORGANISATION_CREATED'
  | 'ORGANISATION_UPDATED'
  | 'ORGANISATION_VIEWED'
  | 'CERTIFICATE_GENERATED'
  | 'CERTIFICATE_REVOKED'
  | 'ORGANISATION_SWITCHED';

export interface AuditEvent {
  AuditEventID: string;
  Timestamp: string;
  EventType: AuditEventType;
  UserID: string;
  UserDisplayName?: string;
  OrganisationID?: string;
  Details?: string;
}

export interface Paginated<T> {
  Items: T[];
  TotalCount: number;
  Limit: number;
  Offset: number;
}

export interface PaginationParams {
  limit?: number;
  offset?: number;
}

// Matches packages/core/src/models/Errors (BaseError{Status,HttpError,Errors}) via
// httpErrorHandlerMiddleware.ts's response body, and docs/portal/openapi.yml's BaseError schema.
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly httpError: string,
    public readonly errors: string[] = []
  ) {
    super(errors[0] ?? httpError);
    this.name = 'ApiError';
  }
}
