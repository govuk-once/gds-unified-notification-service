// Wraps the real govuk-button component (https://design-system.service.gov.uk/components/button/).
// data-module="govuk-button" enables the real govuk-frontend JS (prevents double submission on
// slow connections) — register it once in client.ts via `createAll(Button)`, not per-instance.
import type { ComponentChildren } from 'preact';

export interface ButtonProps {
  children: ComponentChildren;
  variant?: 'primary' | 'secondary' | 'warning';
  /** Renders as <a class="govuk-button"> instead of <button> — for navigation, not form submission. */
  href?: string;
  type?: 'submit' | 'button';
  disabled?: boolean;
}

export const Button = ({ children, variant = 'primary', href, type = 'submit', disabled }: ButtonProps) => {
  const className = `govuk-button${variant === 'secondary' ? ' govuk-button--secondary' : ''}${variant === 'warning' ? ' govuk-button--warning' : ''}`;

  if (href) {
    return (
      <a
        href={href}
        role="button" // NOSONAR - govuk-frontend requires role="button" on anchors for Space-key keyboard activation
        draggable={false}
        class={className}
        data-module="govuk-button"
      >
        {children}
      </a>
    );
  }

  return (
    <button type={type} class={className} data-module="govuk-button" disabled={disabled}>
      {children}
    </button>
  );
};
