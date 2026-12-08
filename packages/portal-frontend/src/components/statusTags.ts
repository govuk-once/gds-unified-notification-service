// Central mapping from this service's domain statuses to a <Tag> colour, so every page colours
// "Active"/"Invited"/"Revoked" etc. the same way instead of each page picking its own.
import type {
  CertificateStatus,
  OrganisationAdminStatus,
  OrganisationStatus,
  Role,
  UserStatus,
} from '../mock-apis/types';
import type { TagColour } from './Tag';

export const userStatusTag: Record<UserStatus, { text: string; colour: TagColour }> = {
  ACTIVE: { text: 'Active', colour: 'green' },
  INVITED: { text: 'Invited', colour: 'yellow' },
  INVITATION_EXPIRED: { text: 'Invitation expired', colour: 'red' },
  DISABLED: { text: 'Disabled', colour: 'grey' },
};

export const organisationStatusTag: Record<OrganisationStatus, { text: string; colour: TagColour }> = {
  LIVE: { text: 'Live', colour: 'green' },
  ONBOARDING: { text: 'Onboarding', colour: 'blue' },
};

export const organisationAdminStatusTag: Record<OrganisationAdminStatus, { text: string; colour: TagColour }> = {
  ACTIVE: { text: 'Active', colour: 'green' },
  INACTIVE: { text: 'Inactive', colour: 'grey' },
};

export const certificateStatusTag: Record<CertificateStatus, { text: string; colour: TagColour }> = {
  ACTIVE: { text: 'Active', colour: 'green' },
  EXPIRING_SOON: { text: 'Expiring soon', colour: 'orange' },
  EXPIRED: { text: 'Expired', colour: 'grey' },
  REVOKED: { text: 'Revoked', colour: 'red' },
};

export const roleTag: Record<Role, { text: string; colour: TagColour }> = {
  SuperAdmin: { text: 'Super admin', colour: 'purple' },
  Admin: { text: 'Admin', colour: 'blue' },
  Reader: { text: 'Reader', colour: 'grey' },
};
