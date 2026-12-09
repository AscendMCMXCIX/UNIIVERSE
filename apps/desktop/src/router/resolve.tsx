/*
  Server components in the desktop.

  The web app's pages and layouts are React Server Components: async functions that read the database
  and return elements, among them client components ("use client" modules) with plain-data props. Next.js
  runs them on the server and streams the result to the browser. The desktop runs the same functions in
  the app itself, against the local database, and hands React the finished tree:

    - a server component (any component function from src/ outside a "use client" module) is called
      and its result resolved in turn, concurrently with its siblings;
    - a client component, a DOM element or one of React's own types is kept, and its props are searched
      for elements to resolve (a server component passed as children to a client component, as the
      shells and frames do);
    - the children of a <Suspense> are resolved separately, so its fallback shows while they load, as
      streaming does on the web.

  Errors and the redirect()/notFound() signals reject the returned promise; ServerNode turns that into
  a render-time throw for the nearest boundary (src/router/boundaries.tsx).
*/
import { Fragment, Suspense, cloneElement, createElement, isValidElement, use, type ReactElement, type ReactNode } from "react";
import { isClientComponent, markClient } from "../platform/client-marker";

type AnyProps = Record<string, unknown>;

const MAX_PROP_DEPTH = 8;

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";
}

function isPlainObject(value: unknown): value is AnyProps {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isClassComponent(type: { prototype?: unknown }): boolean {
  return !!(type.prototype && (type.prototype as { isReactComponent?: unknown }).isReactComponent);
}

/** A component function that the desktop renders itself: from src/, outside a "use client" module. */
function isServerComponent(type: unknown): type is (props: AnyProps) => unknown {
  return typeof type === "function" && !isClientComponent(type) && !isClassComponent(type);
}

/** Resolves any renderable value: every server component in it is rendered, recursively. */
export async function resolveNode(node: unknown): Promise<ReactNode> {
  if (node === null || node === undefined || typeof node === "boolean" || typeof node === "string" || typeof node === "number" || typeof node === "bigint") return node as ReactNode;
  if (isThenable(node)) return resolveNode(await node);
  if (Array.isArray(node)) return Promise.all(node.map(resolveNode));
  if (isValidElement(node)) return resolveElement(node);
  if (typeof node === "object" && typeof (node as Iterable<unknown>)[Symbol.iterator] === "function") return Promise.all(Array.from(node as Iterable<unknown>, resolveNode));
  return node as ReactNode;
}

async function resolveElement(element: ReactElement): Promise<ReactNode> {
  const { type, key } = element;
  const props = element.props as AnyProps;
  if (isServerComponent(type)) {
    const rendered = await resolveNode(type(props));
    // A keyed server component keeps its key for React's reconciliation.
    return key !== null && key !== undefined ? createElement(Fragment, { key }, rendered) : rendered;
  }
  if ((type as unknown) === Suspense) {
    // Resolved apart from the rest: the fallback shows until the children are ready.
    const fallback = await resolveNode(props.fallback);
    return cloneElement(element, { fallback } as AnyProps, createElement(ServerNode, { promise: lazyResolution(props.children) }));
  }
  const resolved = await resolveProps(props, 0);
  return resolved === props ? element : cloneElement(element, resolved);
}

/** Props with every element in them resolved; the same object when nothing needed resolving. */
async function resolveProps(props: AnyProps, depth: number): Promise<AnyProps> {
  const keys = Object.keys(props);
  const values = await Promise.all(keys.map((k) => resolveValue(props[k], depth)));
  let changed = false;
  const out: AnyProps = {};
  keys.forEach((k, i) => {
    out[k] = values[i];
    if (values[i] !== props[k]) changed = true;
  });
  return changed ? out : props;
}

async function resolveValue(value: unknown, depth: number): Promise<unknown> {
  if (typeof value !== "object" || value === null) return value;
  if (isValidElement(value)) return resolveElement(value);
  if (depth >= MAX_PROP_DEPTH) return value;
  if (Array.isArray(value)) {
    const items = await Promise.all(value.map((v) => resolveValue(v, depth + 1)));
    return items.some((v, i) => v !== value[i]) ? items : value;
  }
  if (isPlainObject(value)) return resolveProps(value, depth + 1);
  // Promises given to client components (read there with use()), dates, maps, class instances: as is.
  return value;
}

const lazyResolutions = new WeakMap<object, Promise<ReactNode>>();

/** One resolution per element object, so a re-render reads the same promise (use() needs that). */
function lazyResolution(node: unknown): Promise<ReactNode> {
  if (typeof node !== "object" || node === null) return Promise.resolve(node as ReactNode);
  let promise = lazyResolutions.get(node);
  if (!promise) {
    promise = resolveNode(node);
    // Errors surface where ServerNode renders; this keeps the browser from reporting them as unhandled.
    promise.catch(() => {});
    lazyResolutions.set(node, promise);
  }
  return promise;
}

/** Renders a resolution: suspends until it is ready, throws its error for the nearest boundary. */
export function ServerNode({ promise }: { promise: Promise<ReactNode> }): ReactNode {
  return use(promise);
}

markClient(ServerNode);

/** A server subtree to render where React can suspend on it. */
export function serverNode(node: unknown, key?: string): ReactElement {
  return createElement(ServerNode, { promise: lazyResolution(node), key });
}
