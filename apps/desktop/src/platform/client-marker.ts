/*
  The components that "use client" modules export (registered by the build: vite.config.ts,
  clientBoundaries). Any other component function from the web app's src/ is a server component, which
  the desktop renders before React sees the tree (src/router/resolve.ts).
*/
const clientComponents = new WeakSet<object>();

export function markClient(...values: unknown[]): void {
  for (const value of values) {
    if (typeof value === "function" || (typeof value === "object" && value !== null)) clientComponents.add(value);
  }
}

export function isClientComponent(type: unknown): boolean {
  return (typeof type === "function" || (typeof type === "object" && type !== null)) && clientComponents.has(type);
}
