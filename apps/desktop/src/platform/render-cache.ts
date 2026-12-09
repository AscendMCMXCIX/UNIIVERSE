/*
  React's cache() contract for the desktop renderer: within one render pass (one navigation or
  refresh), a cached function called again with the same arguments (compared with Object.is, position
  by position, as React does) returns the first call's result. Outside a render pass it simply calls
  the function. The router opens a pass for each render (src/router/app.tsx).

  The pass stays open until the next one begins, rather than being scoped to a call stack: server
  components continue after awaits, and the browser has no async context to carry the pass across
  them. Only one render is current at a time; a straggling call from a superseded render reads the
  database afresh, so it cannot bring older data into the new pass.
*/

type Trie = { value?: { result: unknown }; primitives?: Map<unknown, Trie>; objects?: WeakMap<object, Trie> };

type AnyFunction = (...args: never[]) => unknown;

let activePass: WeakMap<AnyFunction, Trie> | null = null;

export function beginRenderPass(): void {
  activePass = new WeakMap();
}

function child(node: Trie, arg: unknown): Trie {
  if ((typeof arg === "object" && arg !== null) || typeof arg === "function") {
    node.objects ??= new WeakMap();
    let next = node.objects.get(arg as object);
    if (!next) node.objects.set(arg as object, (next = {}));
    return next;
  }
  node.primitives ??= new Map();
  let next = node.primitives.get(arg);
  if (!next) node.primitives.set(arg, (next = {}));
  return next;
}

export function cache<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  return function cached(...args: A): R {
    const pass = activePass;
    if (!pass) return fn(...args);
    let node = pass.get(fn as AnyFunction);
    if (!node) pass.set(fn as AnyFunction, (node = {}));
    for (const arg of args) node = child(node, arg);
    if (node.value) return node.value.result as R;
    const result = fn(...args);
    node.value = { result };
    // A rejected promise is not kept: a later call in the same pass tries again, as a failed
    // request would.
    if (result instanceof Promise) result.catch(() => (node.value = undefined));
    return result;
  };
}
