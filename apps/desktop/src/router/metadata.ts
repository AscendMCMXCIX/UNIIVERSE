/*
  Page titles, from the same metadata exports the web app gives Next.js: the root's title (with its
  "%s · <name>" template), then each layout's and the page's `metadata` or generateMetadata(), the
  deepest title winning. The document's title follows the page, as on the web (assistive technology
  reads it); the window's own title bar and task bar keep the product's name, from the shell's config
  (Q4 (a), docs/2.0/decisions/0016-window-and-shell.md).
*/
import type { Match } from "./routes";

type Module = Record<string, unknown>;
type Title = string | { default?: string; template?: string; absolute?: string } | null | undefined;
interface Metadata {
  title?: Title;
}

/** The root's metadata, which the desktop's own root layout supplies. */
export type MetadataSource = () => Promise<Metadata>;

async function metadataOf(mod: Module | undefined, params: Record<string, string | string[]>): Promise<Metadata | null> {
  if (!mod) return null;
  try {
    if (typeof mod.generateMetadata === "function") return ((await (mod.generateMetadata as (p: unknown) => Promise<Metadata>)({ params: Promise.resolve(params), searchParams: Promise.resolve({}) })) ?? null) as Metadata | null;
    if (mod.metadata && typeof mod.metadata === "object") return mod.metadata as Metadata;
  } catch (error) {
    console.error("[desktop] metadata:", error);
  }
  return null;
}

export async function collectMetadata(match: Match | null, root: MetadataSource, loaded: (l: (() => Promise<Module>) | undefined) => Module | undefined): Promise<{ title: string }> {
  const rootMeta = await root().catch(() => ({}) as Metadata);
  const chain: Array<Metadata | null> = [rootMeta];
  if (match) {
    const segs = match.route.segments.slice(1);
    chain.push(...(await Promise.all(segs.map((s) => metadataOf(loaded(s.layout), match.params)))));
    chain.push(await metadataOf(loaded(match.route.page), match.params));
  }
  let template: string | undefined;
  let title = "";
  for (const meta of chain) {
    const t = meta?.title;
    if (t === undefined || t === null) continue;
    if (typeof t === "string") title = template ? template.replace("%s", t) : t;
    else {
      if (t.absolute) title = t.absolute;
      else if (t.default) title = t.default;
      if (t.template) template = t.template;
    }
  }
  return { title };
}

export function applyMetadata(meta: { title: string }): void {
  if (meta.title) document.title = meta.title;
}
