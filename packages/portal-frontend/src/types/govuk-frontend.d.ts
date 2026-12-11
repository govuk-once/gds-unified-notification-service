// govuk-frontend ships no TypeScript declarations (no "types" field, no .d.ts files in the
// published package — confirmed against the installed copy). Minimal ambient typing covering
// only what client.ts actually uses.
declare module 'govuk-frontend' {
  export class Button {}
  export class ServiceNavigation {}
  export function createAll<T>(Component: new (...args: never[]) => T, config?: unknown, scope?: ParentNode): void;
}
