// Marks a region of an otherwise-static page for client-side hydration. The build renders this
// component's children as real initial HTML (so the page works with JS disabled, and there's
// something to see before hydration runs); src/client.ts finds every [data-island] element in the
// browser and hydrates it with the matching entry from its `islands` registry.
import type { ComponentChildren } from 'preact';

export interface IslandProps<P> {
  name: string;
  props: P;
  children: ComponentChildren;
}

export const Island = <P,>({ name, props, children }: IslandProps<P>) => (
  <div data-island={name} data-props={JSON.stringify(props)}>
    {children}
  </div>
);
