// Wraps the real govuk-summary-list component
// (https://design-system.service.gov.uk/components/summary-list/) — the key/value rows used on
// the User and Organisation detail screens (e.g. Name, Email address, Invitation, Last signed in).
import type { ComponentChildren } from 'preact';

export interface SummaryListRow {
  key: string;
  value: ComponentChildren;
  action?: { text: string; href: string; visuallyHiddenSuffix?: string };
}

export interface SummaryListProps {
  rows: SummaryListRow[];
}

export const SummaryList = ({ rows }: SummaryListProps) => (
  <dl class="govuk-summary-list">
    {rows.map((row) => (
      <div class="govuk-summary-list__row" key={row.key}>
        <dt class="govuk-summary-list__key">{row.key}</dt>
        <dd class="govuk-summary-list__value">{row.value}</dd>
        {row.action && (
          <dd class="govuk-summary-list__actions">
            <a class="govuk-link" href={row.action.href}>
              {row.action.text}
              {row.action.visuallyHiddenSuffix && (
                <span class="govuk-visually-hidden"> {row.action.visuallyHiddenSuffix}</span>
              )}
            </a>
          </dd>
        )}
      </div>
    ))}
  </dl>
);
