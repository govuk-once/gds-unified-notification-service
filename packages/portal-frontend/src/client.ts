// Browser entry point, bundled by build.ts and loaded via <script type="module"> in Template.tsx.
// Two jobs: start govuk-frontend's own component scripts (buttons, service navigation, etc.), then
// hydrate any islands present on this particular page — a page with none loads no Preact at all.
import { createAll, Button, ServiceNavigation } from 'govuk-frontend';
import { requireAuth } from './auth';

// GOV.UK Frontend progressive-enhancement flags. Equivalent to the inline script recommended by
// govuk-frontend but kept here to avoid an inline script that would need a CSP hash exception.
document.body.classList.add('js-enabled');
if ('noModule' in HTMLScriptElement.prototype) {
  document.body.classList.add('govuk-frontend-supported');
}

createAll(Button);
createAll(ServiceNavigation);

// The callback and sign-out pages handle their own auth state; all other pages require a valid session.
const { pathname } = window.location;
if (pathname !== '/callback' && pathname !== '/sign-out') {
  await requireAuth();
}

// Lazily imported so a page with no islands never downloads Preact or any island code.
const islands: Record<string, () => Promise<{ default: unknown }>> = {
  'current-user-panel': () => import('./islands/CurrentUserPanel'),
  'user-search': () => import('./islands/UserSearch'),
  'sign-in-callback-handler': () => import('./islands/SignInCallbackHandler'),
  'sign-out-handler': () => import('./islands/SignOutHandler'),
};

const islandElements = document.querySelectorAll<HTMLElement>('[data-island]');
if (islandElements.length > 0) {
  const { h, hydrate } = await import('preact');
  await Promise.all(
    Array.from(islandElements).map(async (el) => {
      const name = el.dataset.island;
      const loader = name ? islands[name] : undefined;
      if (!loader) {
        console.error(`No island registered for data-island="${name ?? ''}"`);
        return;
      }
      const { default: Component } = (await loader()) as { default: (props: unknown) => unknown };
      const props = JSON.parse(el.dataset.props ?? '{}') as Record<string, unknown>;
      hydrate(h(Component, props), el);
    })
  );
}
