import { DATA_DRAGON_ORIGIN } from "@/domain/player-card";

/*
  Where an image's address goes before an element shows it (the images decision record, ADR 0014).
  On the website, nowhere: imageSrc returns the address it is given, so every image is fetched
  exactly as it was built (Data Dragon, CommunityDragon, the server's own image routes, data: and
  blob: previews).

  The desktop build swaps this module for apps/desktop/src/platform/image-src.ts, which sends the
  images of other hosts and of the server's image routes through the shell's image scheme, a disk
  cache in front of them, by replacing the address's prefix. So shared code keeps building the
  web's addresses, and each element that shows an image maps its address once, with imageSrc, and
  uses the result everywhere it compares it (useImageFailure reads the element's src back).
  src/app/image-sinks.test.ts checks each file, not each element: a .tsx file under src/ that
  shows an image (an <img> or <source>, new Image(), a CSS url()) imports imageSrc, or is on its
  list of exceptions with their reasons. It cannot tell that a second element in a file that
  already maps one skipped the seam: map every element. The desktop's read-paths spec
  (apps/desktop/e2e/read-paths.spec.ts) catches such an element only where the demo data renders it.
*/

/** The address an element should load for `url`: on the website, `url` itself. Null and undefined pass through. */
export function imageSrc(url: string): string;
export function imageSrc(url: string | null): string | null;
export function imageSrc(url: string | undefined): string | undefined;
export function imageSrc(url: string | null | undefined): string | null | undefined;
export function imageSrc(url: string | null | undefined): string | null | undefined {
  return url;
}

/**
 * The image host pages connect to early, while their own data is on its way: Data Dragon, where
 * champion art and portraits come from. Null where no page should (the desktop, whose images come
 * from its own shell), and the layouts then render no preconnect.
 */
export const IMAGE_PRECONNECT: string | null = DATA_DRAGON_ORIGIN;
