import { imageSrc } from "@/lib/image-src";

/**
 * When an animated branding image (GIF) shows its still first frame instead: for people who ask
 * for reduced motion. Every other screen, phones included, gets the animation: it is served from
 * its web copy (an animated WebP at the size the app draws it, about half a megabyte for the
 * team's 7.6 MB logo) and kept by the browser for a year, so a phone downloads it once.
 */
export const STILL_MEDIA = "(prefers-reduced-motion: reduce)";

/**
 * A branding image that may be animated: where `STILL_MEDIA` matches, the browser fetches the still
 * frame and never the animation. Plain <img> otherwise, so it works in server and client components.
 * The <picture> around it takes no part in the layout (display: contents), so the image's own
 * classes size it: a flex row that runs short of room can never shrink the picture and squash the
 * image inside it (a logo drawn taller than wide). Its <source> takes no part either (display:
 * none; the browser picks the source from its attributes, never its style). Without that, the
 * picture's children join the parent's layout and the source becomes an empty box of its own: an
 * item in a flex row, which takes the row's gap before the logo (the sidebar's logo sat 0.75rem off
 * its rail's centre), or a cell in a grid, which adds an empty row.
 * Both addresses are mapped once (src/lib/image-src.ts); a local file's blob: or data: preview
 * (Branding settings) stays as it is.
 */
export function BrandImage({ src, still, alt = "", className }: { src: string; still?: string | null; alt?: string; className?: string }) {
  const shown = imageSrc(src);
  const stillShown = imageSrc(still);
  if (!stillShown || stillShown === shown) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={shown} alt={alt} className={className} />;
  }
  return (
    <picture className="contents">
      <source srcSet={stillShown} media={STILL_MEDIA} className="hidden" />
      <img src={shown} alt={alt} className={className} />
    </picture>
  );
}
