// Browser entry point, bundled by build.ts and loaded via <script type="module"> in Template.tsx.
// Two jobs: start govuk-frontend's own component scripts (buttons, service navigation, etc.), then
// hydrate any islands present on this particular page — a page with none loads no Preact at all.
import { createAll, Button, ServiceNavigation } from 'govuk-frontend';

createAll(Button);
createAll(ServiceNavigation);

// Lazily imported so a page with no islands never downloads Preact or any island code.
const islands: Record<string, () => Promise<{ default: unknown }>> = {
  'user-search': () => import('./islands/UserSearch'),
};

const islandElements = document.querySelectorAll<HTMLElement>('[data-island]');
if (islandElements.length > 0) {
  void (async () => {
    const { h, hydrate } = await import('preact');
    for (const el of islandElements) {
      const name = el.dataset.island;
      const loader = name ? islands[name] : undefined;
      if (!loader) {
        console.error(`No island registered for data-island="${name ?? ''}"`);
        continue;
      }
      const { default: Component } = (await loader()) as { default: (props: unknown) => unknown };
      const props = JSON.parse(el.dataset.props ?? '{}') as Record<string, unknown>;
      hydrate(h(Component as never, props), el);
    }
  })();
}
