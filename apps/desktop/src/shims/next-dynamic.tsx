"use client";

/* next/dynamic in the desktop: React.lazy with the given loading placeholder. */
import { createElement, lazy, Suspense, type ComponentType, type ReactNode } from "react";

type Loader<P> = () => Promise<ComponentType<P> | { default: ComponentType<P> }>;

interface DynamicOptions {
  ssr?: boolean;
  loading?: () => ReactNode;
}

export default function dynamic<P extends object>(loader: Loader<P>, options: DynamicOptions = {}): ComponentType<P> {
  const Lazy = lazy(async () => {
    const loaded = await loader();
    return "default" in (loaded as object) ? (loaded as { default: ComponentType<P> }) : { default: loaded as ComponentType<P> };
  });
  const Loading = options.loading;
  function Dynamic(props: P) {
    return <Suspense fallback={Loading ? <Loading /> : null}>{createElement(Lazy as ComponentType<P>, props)}</Suspense>;
  }
  return Dynamic;
}
