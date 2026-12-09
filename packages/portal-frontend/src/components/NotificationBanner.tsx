// Wraps the real govuk-notification-banner component
// (https://design-system.service.gov.uk/components/notification-banner/). Matches the wireframes'
// "Success"/"Important" banners, but using the library's own markup rather than the wireframes'
// hand-rolled approximation of it.
import type { ComponentChildren } from 'preact';

export interface NotificationBannerProps {
  type?: 'success' | 'important';
  /** Defaults to "Success" (success) or "Important" (important), matching govuk-frontend's own default titles. */
  title?: string;
  heading?: string;
  children?: ComponentChildren;
}

export const NotificationBanner = ({ type = 'important', title, heading, children }: NotificationBannerProps) => {
  const titleId = 'govuk-notification-banner-title';
  const resolvedTitle = title ?? (type === 'success' ? 'Success' : 'Important');

  return (
    <section
      class={`govuk-notification-banner${type === 'success' ? ' govuk-notification-banner--success' : ''}`}
      role={type === 'success' ? 'alert' : undefined}
      aria-labelledby={titleId}
      data-module="govuk-notification-banner"
    >
      <div class="govuk-notification-banner__header">
        <h2 class="govuk-notification-banner__title" id={titleId}>
          {resolvedTitle}
        </h2>
      </div>
      <div class="govuk-notification-banner__content">
        {heading && <h3 class="govuk-notification-banner__heading">{heading}</h3>}
        {children}
      </div>
    </section>
  );
};
