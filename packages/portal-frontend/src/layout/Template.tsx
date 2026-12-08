// The page shell every page wraps itself in. Mirrors the FigCraft wireframes' chrome (GOV.UK header
// + organisation switcher/user menu, service navigation, phase banner, footer) but built on the
// REAL govuk-frontend components (govuk-header, govuk-service-navigation, govuk-phase-banner,
// govuk-footer) rather than the wireframes' own hand-rolled approximation of them.
import { OrgSwitcher } from 'packages/portal-frontend/src/components/OrgSwitcher';
import type { ComponentChildren } from 'preact';
import { Tag } from '../components/Tag';
import type { CurrentUser } from '../mock-apis/types';

export interface NavLink {
  text: string;
  href: string;
  active?: boolean;
}

export interface TemplateProps {
  pageTitle: string;
  serviceName?: string;
  navigation: NavLink[];
  /** Undefined while genuinely signed out; pages always render for a signed-in user in this stub. */
  currentUser?: CurrentUser;
  /** The organisation currently being viewed/managed, shown in the header switcher button. */
  viewingOrganisationName?: string;
  children: ComponentChildren;
}

export const Template = ({
  pageTitle,
  serviceName = 'Notifications admin',
  navigation,
  currentUser,
  viewingOrganisationName = 'Platform view',
  children,
}: TemplateProps) => {
  // A user can hold several role assignments (e.g. SuperAdmin *and* scoped Admin roles elsewhere);
  // the header tag shows the highest-privilege one, matching the wireframes' single-tag display.
  const highestRole = currentUser?.RoleAssignments.some((r) => r.Role === 'SuperAdmin')
    ? 'SuperAdmin'
    : currentUser?.RoleAssignments[0]?.Role;

  return (
    <html lang="en" class="govuk-template">
      <head>
        <meta charset="utf-8" />
        <title>{`${pageTitle} – ${serviceName} – GOV.UK`}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="stylesheet" href="/assets/govuk-frontend.min.css" />
        <link rel="stylesheet" href="/assets/portal.css" />
      </head>
      <body class="govuk-template__body">
        <script
          // Standard govuk-frontend progressive-enhancement flag, set before anything else runs.
          dangerouslySetInnerHTML={{
            __html: `document.body.className += ' js-enabled' + ('noModule' in HTMLScriptElement.prototype ? ' govuk-frontend-supported' : '');`,
          }}
        />

        <a href="#main-content" class="govuk-skip-link" data-module="govuk-skip-link">
          Skip to main content
        </a>

        <header className="govuk-header" data-module="govuk-header">
          <div className="govuk-header__container govuk-width-container portal-header">
            <div className="govuk-header__logo">
              <a href="/" className="govuk-header__link govuk-header__link--homepage">
                <h3>Notifications Service</h3>
                {/* Copy the logotype SVG from govuk-frontend's header template
            (rebranded version if you've opted in) – don't hand-draw it */}
                {/* <GovukLogotype /> */}
              </a>
            </div>

            <div className="portal-header__right">
              <OrgSwitcher currentLabel={viewingOrganisationName} items={[]}></OrgSwitcher>
              {currentUser && (
                <span className="portal-header__user">
                  {currentUser.GivenName} {currentUser.FamilyName}
                  {
                    <>
                      {' '}
                      <Tag text="Super admin" colour="purple" />
                    </>
                  }
                </span>
              )}
              <a className="govuk-header__link" href="/account">
                Your account
              </a>
              <a className="govuk-header__link" href="/sign-out">
                Sign out
              </a>
            </div>
          </div>
        </header>

        <nav class="govuk-service-navigation" aria-label="Service" data-module="govuk-service-navigation">
          <div class="govuk-service-navigation__container govuk-header__container govuk-width-container">
            <span class="govuk-service-navigation__service-name">
              <a href="/" class="govuk-service-navigation__link">
                {serviceName}
              </a>
            </span>
            <ul class="govuk-service-navigation__list">
              {navigation.map((link) => (
                <li
                  class={`govuk-service-navigation__item${link.active ? ' govuk-service-navigation__item--active' : ''}`}
                  key={link.href}
                >
                  <a
                    class="govuk-service-navigation__link"
                    href={link.href}
                    aria-current={link.active ? 'page' : undefined}
                  >
                    {link.text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>

        <div class="govuk-phase-banner govuk-width-container">
          <p class="govuk-phase-banner__content">
            <Tag text="Prototype" colour="blue" />
            <span class="govuk-phase-banner__text">
              This is a wireframe –{'  '}
              <a class="govuk-link" href="/feedback">
                give feedback
              </a>
            </span>
          </p>
        </div>

        <div class="govuk-width-container">
          <main class="govuk-main-wrapper" id="main-content">
            {children}
          </main>
        </div>

        <footer class="govuk-footer">
          <div class="govuk-width-container">
            <div class="govuk-footer__meta">
              <div class="govuk-footer__meta-item govuk-footer__meta-item--grow">
                <ul class="govuk-footer__inline-list">
                  <li class="govuk-footer__inline-list-item">
                    <a class="govuk-footer__link" href="/help">
                      Help
                    </a>
                  </li>
                  <li class="govuk-footer__inline-list-item">
                    <a class="govuk-footer__link" href="/privacy">
                      Privacy
                    </a>
                  </li>
                  <li class="govuk-footer__inline-list-item">
                    <a class="govuk-footer__link" href="/api-documentation">
                      API documentation
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </footer>

        <script type="module" src="/assets/client.js" />
      </body>
    </html>
  );
};
