// The reactive half of the Users list screen (2b in the wireframes): search/role/organisation/status
// filters plus the results table. Statically rendered at build time with its initial result set;
// in the browser it hydrates and refetches from the stub API as filters change — see
// src/client.ts for how it's wired up, and the "islands" note in src/api/index.ts for why the API
// calls underneath can be swapped for real `fetch`s later without touching this file.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../components/Button';
import { Pagination } from '../components/Pagination';
import { Table } from '../components/Table';
import { Tag } from '../components/Tag';
import { userStatusTag } from '../components/statusTags';
import type { Paginated, Role, User, UserStatus } from '../mock-apis/types';
import { getUsers, type GetUsersParams } from '../mock-apis/users';

export interface UserSearchProps {
  initialFilters: GetUsersParams;
  initialResult: Paginated<User>;
}

const DEBOUNCE_MS = 300;

const formatDate = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';

/** Drops undefined/empty values so the query string never contains literal "undefined". */
const toSearchParams = (filters: GetUsersParams): URLSearchParams => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') {
      params.set(key, String(value));
    }
  }
  return params;
};

export default function UserSearch({ initialFilters, initialResult }: UserSearchProps) {
  const [filters, setFilters] = useState<GetUsersParams>(initialFilters);
  const [result, setResult] = useState<Paginated<User>>(initialResult);
  const [loading, setLoading] = useState(false);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const abortController = useRef<AbortController | undefined>(undefined);
  const isFirstRun = useRef(true);

  useEffect(() => {
    // Skip the fetch on mount — initialResult already matches initialFilters exactly (the build
    // rendered them from the same getUsersSync call), so refetching immediately would just be a
    // wasted round trip and a flash of "Loading".
    if (isFirstRun.current) {
      isFirstRun.current = false;
      return;
    }

    clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => {
      abortController.current?.abort();
      const controller = new AbortController();
      abortController.current = controller;
      setLoading(true);

      const url = new URL(window.location.href);
      url.search = toSearchParams(filters).toString();
      window.history.replaceState(null, '', url);

      getUsers(filters, controller.signal)
        .then((next) => {
          setResult(next);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setLoading(false);
        });
    }, DEBOUNCE_MS);

    return () => clearTimeout(debounceTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run on every filter change, not on result/loading
  }, [filters]);

  const buildPageHref = (page: number) => {
    const params = toSearchParams(filters);
    params.set('offset', String((page - 1) * (filters.limit ?? 50)));
    return `?${params.toString()}`;
  };

  return (
    <form
      method="get"
      onSubmit={(e) => {
        // Already reactive on every change below; Apply just exists for the no-JS fallback and to
        // give keyboard/screen-reader users an explicit, expected submit point.
        e.preventDefault();
      }}
    >
      <div class="govuk-grid-row portal-filter-row">
        <div class="govuk-form-group">
          <label class="govuk-label" for="search">
            Search by name or email
          </label>
          <input
            class="govuk-input"
            id="search"
            name="search"
            type="text"
            value={filters.search ?? ''}
            onInput={(e) => setFilters((f) => ({ ...f, search: e.currentTarget.value, offset: 0 }))}
          />
        </div>
        <div class="govuk-form-group">
          <label class="govuk-label" for="role">
            Role
          </label>
          <select
            class="govuk-select"
            id="role"
            name="role"
            value={filters.role ?? ''}
            onChange={(e) =>
              setFilters((f) => ({ ...f, role: (e.currentTarget.value || undefined) as Role | undefined, offset: 0 }))
            }
          >
            <option value="">All roles</option>
            <option value="SuperAdmin">Super admin</option>
            <option value="Admin">Admin</option>
            <option value="Reader">Reader</option>
          </select>
        </div>
        <div class="govuk-form-group">
          <label class="govuk-label" for="status">
            Status
          </label>
          <select
            class="govuk-select"
            id="status"
            name="status"
            value={filters.status ?? ''}
            onChange={(e) =>
              setFilters((f) => ({
                ...f,
                status: (e.currentTarget.value || undefined) as UserStatus | undefined,
                offset: 0,
              }))
            }
          >
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="INVITED">Invited</option>
            <option value="INVITATION_EXPIRED">Invitation expired</option>
            <option value="DISABLED">Disabled</option>
          </select>
        </div>
        <Button type="submit" variant="secondary">
          Apply
        </Button>
      </div>

      <p class="govuk-body" aria-live="polite">
        {loading
          ? 'Loading…'
          : `Showing ${result.Items.length ? result.Offset + 1 : 0} to ${result.Offset + result.Items.length} of ${result.TotalCount} users`}
      </p>

      <Table<User>
        getRowKey={(u) => u.UserID}
        columns={[
          {
            key: 'name',
            label: 'Name',
            render: (u) => (
              <a class="govuk-link" href={`/users/${u.UserID}`}>
                {u.GivenName} {u.FamilyName}
              </a>
            ),
          },
          { key: 'email', label: 'Email', render: (u) => u.Email },
          {
            key: 'status',
            label: 'Status',
            render: (u) => <Tag text={userStatusTag[u.Status].text} colour={userStatusTag[u.Status].colour} />,
          },
          { key: 'lastSignedIn', label: 'Last signed in', render: (u) => formatDate(u.LastSeenAt) },
        ]}
        rows={result.Items}
      />

      <Pagination
        totalCount={result.TotalCount}
        limit={result.Limit}
        offset={result.Offset}
        buildHref={buildPageHref}
      />
    </form>
  );
}
