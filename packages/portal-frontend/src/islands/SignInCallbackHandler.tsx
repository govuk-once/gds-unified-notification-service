import { useEffect, useState } from 'preact/hooks';
import { handleCallback } from '../auth';

export default function SignInCallbackHandler() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    handleCallback().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'An unexpected error occurred during sign in');
    });
  }, []);

  if (error) {
    return (
      <div class="govuk-error-summary" data-module="govuk-error-summary">
        <div role="alert">
          <h2 class="govuk-error-summary__title">There was a problem signing in</h2>
          <div class="govuk-error-summary__body">
            <p class="govuk-body">{error}</p>
            <p class="govuk-body">
              <a class="govuk-link" href="/">
                Try again
              </a>
            </p>
          </div>
        </div>
      </div>
    );
  }

  return <p class="govuk-body">Signing in, please wait…</p>;
}
