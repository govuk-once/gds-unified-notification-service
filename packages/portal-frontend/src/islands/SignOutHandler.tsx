import { useEffect, useState } from 'preact/hooks';
import { signOut } from '../auth';

export default function SignOutHandler() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      signOut();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'An unexpected error occurred during sign out');
    }
  }, []);

  if (error) {
    return (
      <div class="govuk-error-summary" data-module="govuk-error-summary">
        <div role="alert">
          <h2 class="govuk-error-summary__title">There was a problem signing out</h2>
          <div class="govuk-error-summary__body">
            <p class="govuk-body">{error}</p>
            <p class="govuk-body">
              <a class="govuk-link" href="/">
                Return to overview
              </a>
            </p>
          </div>
        </div>
      </div>
    );
  }

  return <p class="govuk-body">Signing out, please wait…</p>;
}
