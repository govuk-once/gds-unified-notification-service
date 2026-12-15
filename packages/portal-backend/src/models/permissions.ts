export enum Resource {
  User = 'User',
  Certificate = 'Certificate',
  Organisation = 'Organisation',
}

export enum Action {
  Profile = 'Profile',
  List = 'List',
  Create = 'Create',
  Update = 'Update',
  Delete = 'Delete',
  Revoke = 'Revoke',
  Restore = 'Restore',
}

export type Perm = [Resource, Action];

export const roleDefinitions: Record<string, Perm[]> = {
  SUPER_ADMIN: [
    [Resource.User, Action.Profile],
    [Resource.User, Action.List],
    [Resource.User, Action.Create],
    [Resource.User, Action.Update],
    [Resource.User, Action.Delete],
    [Resource.Certificate, Action.List],
    [Resource.Certificate, Action.Revoke],
    [Resource.Certificate, Action.Restore],
    [Resource.Organisation, Action.List],
    [Resource.Organisation, Action.Create],
    [Resource.Organisation, Action.Update],
  ],
  ADMIN: [
    [Resource.User, Action.Profile],
    [Resource.Certificate, Action.List],
    [Resource.Certificate, Action.Revoke],
    [Resource.Organisation, Action.List],
  ],
  SELF: [[Resource.User, Action.Profile]],
};
