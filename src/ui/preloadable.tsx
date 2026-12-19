/**
 * Bundle size: a component that lives in a chunk of its own, with a way to fetch that chunk early.
 *
 * Once the chunk is in (preloaded, or after the first render that needed it), the component renders
 * straight away, without suspending, so a part fetched before the first paint shows on that paint
 * with no flicker. Until then it renders `fallback` (sized like the real thing, to keep the layout
 * still). A failed fetch (offline with a stale cache, say) is tried again the next time.
 */
import { Suspense, use, type ComponentType, type ReactNode } from 'react';

export interface Preloadable<P> {
  (props: P): ReactNode;
  /** Fetch the chunk now; resolves once the component renders without suspending. */
  preload: () => Promise<ComponentType<P>>;
}

export function preloadable<P extends object>(load: () => Promise<ComponentType<P>>, fallback: (props: P) => ReactNode = () => null): Preloadable<P> {
  let ready: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  function preload(): Promise<ComponentType<P>> {
    pending ??= load().then(
      (c) => (ready = c),
      (e: unknown) => {
        pending = null;
        throw e;
      },
    );
    return pending;
  }
  function Inner(props: P) {
    const C = ready ?? use(preload());
    return <C {...props} />;
  }
  function Component(props: P) {
    return (
      <Suspense fallback={fallback(props)}>
        <Inner {...props} />
      </Suspense>
    );
  }
  return Object.assign(Component, { preload });
}
