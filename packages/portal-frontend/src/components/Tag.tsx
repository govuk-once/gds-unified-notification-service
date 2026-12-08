// Wraps the real govuk-tag component (https://design-system.service.gov.uk/components/tag/).
// No JS module to initialise — it's just markup + CSS.
export type TagColour =
  'grey' | 'green' | 'turquoise' | 'blue' | 'light-blue' | 'purple' | 'pink' | 'red' | 'orange' | 'yellow';

export interface TagProps {
  text: string;
  /** Default (no modifier class) renders govuk-frontend's default dark-blue tag. */
  colour?: TagColour;
}

export const Tag = ({ text, colour }: TagProps) => (
  <strong class={`govuk-tag${colour ? ` govuk-tag--${colour}` : ''}`}>{text}</strong>
);
