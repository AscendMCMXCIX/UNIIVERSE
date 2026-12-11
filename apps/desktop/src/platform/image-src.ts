/*
  The desktop's answer to src/lib/image-src.ts, which the desktop build swaps for this module
  (apps/desktop/vite.config.ts, SWAPS; the images decision record, ADR 0014).

  The page loads every image from another host, and the server's image routes, through the shell's
  image scheme: an allowlist in front of a disk cache (src-tauri/src/images), which fetches Data
  Dragon's art without any credential and the server's pictures with the session where they need
  it. Here an address's prefix is replaced, and nothing more: what is answered, and what is refused,
  is the shell's allowlist's to decide.
    - Data Dragon's origin becomes <base>ddragon/.
    - CommunityDragon's becomes <base>cdragon/. The shell refuses those files until the owner
      decides D9, so the web's own fallbacks show: a tier-coloured dot for a rank's crest, the
      built-in shapes for the role icons.
    - The server's image routes (SERVER_IMAGE_ROUTES) become <base>server/api/..., their query kept.
    - An address that already starts with the base is returned as it is, so mapping twice changes
      nothing (the Card Studio reads a picture's currentSrc back and shows it again).
    - Anything else stays as it is: data: and blob: previews, the app's own files (/resource-icons/),
      and other hosts, which the page's policy refuses (img-src names only the app, data:, blob: and
      the scheme), so their images fail into the fallbacks as an unreachable host does on the web.
  The base is imageProtocolBase() (src/platform/native.ts): the shell's own address for its scheme,
  or https://imagecache.localhost/ outside it.
*/
import type * as Web from "../../../../src/lib/image-src";
import { imageProtocolBase } from "./native";
import type * as Self from "./image-src";

const DATA_DRAGON = "https://ddragon.leagueoflegends.com/";
const COMMUNITY_DRAGON = "https://raw.communitydragon.org/";

/** The server's image routes, as the web builds their addresses (each with ?v=): members' pictures, the brand images and the public lineup's pictures. */
export const SERVER_IMAGE_ROUTES = Object.freeze(["/api/avatars/", "/api/card-banners/", "/api/branding/", "/api/public/avatars/", "/api/public/card-banners/"]);

/** `url` as the page asks the shell for it, on the scheme at `base` (an address ending in "/"), or `url` itself where the shell does not serve it. */
export function shellImageAddress(url: string, base: string): string {
  if (url.startsWith(base)) return url;
  if (url.startsWith(DATA_DRAGON)) return `${base}ddragon/${url.slice(DATA_DRAGON.length)}`;
  if (url.startsWith(COMMUNITY_DRAGON)) return `${base}cdragon/${url.slice(COMMUNITY_DRAGON.length)}`;
  if (SERVER_IMAGE_ROUTES.some((route) => url.startsWith(route))) return `${base}server${url}`;
  return url;
}

export function imageSrc(url: string): string;
export function imageSrc(url: string | null): string | null;
export function imageSrc(url: string | undefined): string | undefined;
export function imageSrc(url: string | null | undefined): string | null | undefined;
export function imageSrc(url: string | null | undefined): string | null | undefined {
  return typeof url === "string" ? shellImageAddress(url, imageProtocolBase()) : url;
}

/** No preconnect: the desktop's images come from its own shell, never from another host. */
export const IMAGE_PRECONNECT: string | null = null;

/** The same exports as the web module, checked when the desktop is type-checked. */
type Provides<T extends typeof Web> = T;
export type ProvidesWebExports = Provides<typeof Self>;
