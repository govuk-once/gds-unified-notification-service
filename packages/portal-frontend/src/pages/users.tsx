// 2b "Users list" from the FigCraft wireframes. Demonstrates the whole pattern this package is
// built around: a static Template shell, a reusable Button for the page-level action, and one
// Island (the search/filter/table) that hydrates in the browser while everything else ships as
// plain HTML.
import { Button } from '../components/Button';
import { Island } from '../components/Island';
import UserSearch from '../islands/UserSearch';
import { Template } from '../layout/Template';
import { getUsersSync } from '../mock-apis/users';

// Every other api/*.ts call is async (it simulates latency, see stubClient.ts), but build.ts's
// page-render step is synchronous today (see build.ts) — so this page can't `await
// getCurrentUser()` for the header's signed-in-user details yet. Until build.ts grows an async
// data-loading contract for pages, Template just renders without `currentUser` here.
export default function UsersPage() {
  const initialFilters = {};
  const initialResult = getUsersSync(initialFilters);

  return (
    <Template
      pageTitle="Users"
      navigation={[
        { text: 'Overview', href: '/' },
        { text: 'Organisations', href: '/organisations' },
        { text: 'Users', href: '/users', active: true },
        { text: 'Audit log', href: '/audit-log' },
      ]}
    >
      <div class="portal-page-header">
        <h1 class="govuk-heading-xl">Users</h1>
        <Button href="/users/invite">Invite a user</Button>
      </div>

      <Island name="user-search" props={{ initialFilters, initialResult }}>
        <UserSearch initialFilters={initialFilters} initialResult={initialResult} />
      </Island>
    </Template>
  );
}
