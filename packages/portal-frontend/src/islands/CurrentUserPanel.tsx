// Overview page island: fetches the signed-in user's identity and role assignments from GET /v1/me
// and displays them. Handles loading and error states inline.
import { useEffect, useState } from 'preact/hooks';
import type { MeResult } from '../api/session';
import { fetchCurrentUser } from '../api/session';
import type { ApiError } from '../mock-apis/types';

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Super admin',
  ADMIN: 'Admin',
  READER: 'Reader',
};

export default function CurrentUserPanel() {
  const [user, setUser] = useState<MeResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    fetchCurrentUser(controller.signal)
      .then((result) => {
        setUser(result);
        setLoading(false);
      })
      .catch((err: ApiError | Error) => {
        if ((err as DOMException).name === 'AbortError') return;
        setError('name' in err && (err as ApiError).status === 403 ? 'Access denied.' : 'Failed to load user details.');
        setLoading(false);
      });
    return () => controller.abort();
  }, []);

  if (loading) {
    return (
      <div class="govuk-body" aria-live="polite">
        Loading…
      </div>
    );
  }

  if (error || !user) {
    return (
      <div class="govuk-notification-banner govuk-notification-banner--problem" role="alert">
        <div class="govuk-notification-banner__header">
          <h2 class="govuk-notification-banner__title">There is a problem</h2>
        </div>
        <div class="govuk-notification-banner__content">
          <p class="govuk-body">{error ?? 'Could not load your account details.'}</p>
        </div>
      </div>
    );
  }

  return (
    <div class="govuk-summary-card">
      <div class="govuk-summary-card__title-wrapper">
        <h2 class="govuk-summary-card__title">Signed in as</h2>
      </div>
      <div class="govuk-summary-card__content">
        <dl class="govuk-summary-list">
          <div class="govuk-summary-list__row">
            <dt class="govuk-summary-list__key">Email</dt>
            <dd class="govuk-summary-list__value">{user.email}</dd>
          </div>
          <div class="govuk-summary-list__row">
            <dt class="govuk-summary-list__key">Roles</dt>
            <dd class="govuk-summary-list__value">
              {user.roles.length === 0 ? (
                <span class="govuk-hint">No roles assigned</span>
              ) : (
                <ul class="govuk-list">
                  {user.roles.map((r) => (
                    <li key={`${r.roleName}:${r.scope}`}>
                      <strong class="govuk-tag govuk-tag--purple">{ROLE_LABELS[r.roleName] ?? r.roleName}</strong>
                      {r.scope !== '*' && <span class="govuk-hint govuk-!-margin-left-1">{r.scope}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </div>
        </dl>
      </div>
    </div>
  );
}
