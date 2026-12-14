// Organisation switcher shown in the header. Not a govuk-frontend component: built on a native
// <details> disclosure so it works without JavaScript. Menu items are plain links to
// /switch-organisation, which keeps the page type and redirects. org-switcher.js adds
// Escape / click-outside behaviour on the client.

export interface OrgSwitcherItem {
  id: string;
  label: string;
  href: string;
  current?: boolean;
}

export interface OrgSwitcherProps {
  /** Short name shown on the button, e.g. "DVLA" or "Platform view". */
  currentLabel: string;
  items: OrgSwitcherItem[];
  heading?: string;
  id?: string;
}

export const OrgSwitcher = ({
  currentLabel,
  items,
  heading = 'Switch organisation',
  id = 'portal-org-switcher',
}: OrgSwitcherProps) => {
  // Nothing to switch to: just show where they are.
  if (items.length <= 1) {
    return (
      <span class="portal-org-switcher__static">
        Organisation: <strong>{currentLabel}</strong>
      </span>
    );
  }

  const headingId = `${id}-heading`;

  return (
    <details class="portal-org-switcher" id={id} data-module="portal-org-switcher">
      <summary class="portal-org-switcher__toggle">
        Organisation: <strong>{currentLabel}</strong>
        <span class="portal-org-switcher__chevron" aria-hidden="true" />
      </summary>
      <div class="portal-org-switcher__menu">
        <p class="portal-org-switcher__heading" id={headingId}>
          {heading}
        </p>
        <ul class="portal-org-switcher__list" aria-labelledby={headingId}>
          {items.map((item) => (
            <li class="portal-org-switcher__item" key={item.id}>
              {item.current ? (
                <span class="portal-org-switcher__link portal-org-switcher__link--current" aria-current="true">
                  {item.label}
                </span>
              ) : (
                <a class="portal-org-switcher__link" href={item.href}>
                  {item.label}
                </a>
              )}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
};

export const buildOrgSwitcherItems = ({
  orgs,
  isSuperAdmin,
  currentOrgId,
  returnTo,
}: {
  orgs: { id: string; shortName: string }[];
  isSuperAdmin: boolean;
  currentOrgId?: string; // undefined on platform pages
  returnTo: string; // current path, e.g. /org/dvla/certificates
}): OrgSwitcherItem[] => {
  const href = (org: string) =>
    `/switch-organisation?org=${encodeURIComponent(org)}&returnTo=${encodeURIComponent(returnTo)}`;

  return [
    ...(isSuperAdmin
      ? [{ id: 'platform', label: 'Platform view', href: href('platform'), current: !currentOrgId }]
      : []),
    ...orgs.map((o) => ({ id: o.id, label: o.shortName, href: href(o.id), current: o.id === currentOrgId })),
  ];
};
