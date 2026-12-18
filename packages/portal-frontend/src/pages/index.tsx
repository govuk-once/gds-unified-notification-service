import { Island } from '../components/Island';
import CurrentUserPanel from '../islands/CurrentUserPanel';
import { Template } from '../layout/Template';

const NAV = [
  { text: 'Overview', href: '/', active: true },
  { text: 'Organisations', href: '/organisations' },
  { text: 'Users', href: '/users' },
  { text: 'Audit log', href: '/audit-log' },
];

export default function OverviewPage() {
  return (
    <Template pageTitle="Overview" navigation={NAV}>
      <h1 class="govuk-heading-xl">Overview</h1>
      <Island name="current-user-panel" props={{}}>
        <CurrentUserPanel />
      </Island>
    </Template>
  );
}
