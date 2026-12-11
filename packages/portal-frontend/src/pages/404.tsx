import { Template } from '../layout/Template';

const NAV = [
  { text: 'Overview', href: '/' },
  { text: 'Organisations', href: '/organisations' },
  { text: 'Users', href: '/users' },
  { text: 'Audit log', href: '/audit-log' },
];

export default function NotFoundPage() {
  return (
    <Template pageTitle="Page not found" navigation={NAV}>
      <h1 class="govuk-heading-xl">Page not found</h1>
      <p class="govuk-body">If you typed the web address, check it is correct.</p>
      <p class="govuk-body">
        <a class="govuk-link" href="/">
          Go to overview
        </a>
      </p>
    </Template>
  );
}
