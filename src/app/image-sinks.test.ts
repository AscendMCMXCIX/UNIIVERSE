import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/*
  Every image a component shows takes its address through the image seam, imageSrc
  (src/lib/image-src.ts). On the website it changes nothing. The desktop swaps it for a module that
  sends the images of other hosts and of the server's own image routes through the shell's image
  scheme (apps/desktop/src/platform/image-src.ts, ADR 0014): an image that skipped it would fail on
  the desktop, whose page policy allows no other host, and fall back to its stand-in there for good.

  So every .tsx file under src/ that shows an image (an <img> or <source> element, new Image(), or
  a CSS url() other than an SVG fragment's url(#...)) imports imageSrc, or is listed below with the
  reason it needs none. The element maps its address once and uses the result everywhere it
  compares it (docs/STANDARDS.md, "Images"); a component that shows images through RemoteImage,
  BrandImage, Avatar or another component that maps them shows none of its own here.

  The check reads each file, not each element: it cannot tell that a second element, in a file that
  imports imageSrc, skipped it. Each element is its author's to map; the desktop's read-paths spec
  (apps/desktop/e2e/read-paths.spec.ts) catches one that skipped it only where the demo data renders it.
*/

const SRC = join(process.cwd(), "src");

/** Files that show images without the seam, each with its reason. */
const EXEMPT: Record<string, string> = {
  "components/install/install-app.tsx": "the website's own app icon (/icons/icon-192.png), in Install App: the desktop is the installed app and never shows the entry",
  "components/resources/resource-icon.tsx": "the app's own files (/resource-icons/<site>.png): the desktop build ships them (apps/desktop/build/resource-icons.ts) and serves them from its own origin",
  "components/profile/avatar-upload.tsx": "the blob: address of a picture the member has just chosen on their device, while they crop it: never an address of a host",
  "components/settings/branding-panel.tsx": "the still frame of a file the administrator has just chosen, drawn from its blob: address; the panel shows its previews through BrandImage, which maps them",
};

/** What shows an image in a component. */
const SINKS: ReadonlyArray<{ what: string; pattern: RegExp }> = [
  { what: "an <img> element", pattern: /<img[\s/>]/ },
  { what: "a <source> element", pattern: /<source[\s/>]/ },
  { what: "new Image()", pattern: /\bnew Image\(/ },
  // Not an SVG fragment (url(#gradient)): a paint server on the same page, which loads nothing.
  { what: "a CSS url()", pattern: /\burl\((?!#)/ },
];

const SEAM_IMPORT = /import\s*\{[^}]*\bimageSrc\b[^}]*\}\s*from\s*["']@\/lib\/image-src["']/;

/** The ways `source` shows an image. */
export function imageSinks(source: string): string[] {
  return SINKS.filter(({ pattern }) => pattern.test(source)).map(({ what }) => what);
}

/** What is wrong with one file, or null when it follows the rule. `file` is its path from src/. */
export function imageSinkProblem(file: string, source: string): string | null {
  const sinks = imageSinks(source);
  const seam = SEAM_IMPORT.test(source);
  if (file in EXEMPT) {
    if (!sinks.length) return `${file} is listed as showing images without imageSrc, but shows none: remove it from the list`;
    if (seam) return `${file} is listed as showing images without imageSrc, but imports it: remove it from the list`;
    return null;
  }
  if (sinks.length && !seam) return `${file} shows images (${sinks.join(", ")}) without imageSrc from @/lib/image-src: map each address once with it, or list the file with its reason`;
  return null;
}

function components(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return components(path);
    return name.endsWith(".tsx") ? [path] : [];
  });
}

describe("every file that shows an image imports imageSrc", () => {
  const files = components(SRC).map((path) => ({ file: relative(SRC, path).split("\\").join("/"), source: readFileSync(path, "utf8") }));
  const showing = files.filter(({ source }) => imageSinks(source).length > 0);

  it("finds the components that show images", () => {
    expect(files.length).toBeGreaterThan(250);
    // The shared image components, and the ones that draw art, crests and logos of their own.
    for (const file of ["components/ui/remote-image.tsx", "components/brand-image.tsx", "components/match-history/icon-img.tsx", "components/players/rank-emblem.tsx", "components/players/card-art.tsx", "components/role-icon.tsx", "components/champions/sortable-pool.tsx"]) {
      expect(showing.map((f) => f.file)).toContain(file);
    }
  });

  it("finds imageSrc imported in every file that shows an image, but the files listed with their reasons", () => {
    expect(files.map(({ file, source }) => imageSinkProblem(file, source)).filter(Boolean)).toEqual([]);
  });

  it("lists only files that exist", () => {
    const known = new Set(files.map((f) => f.file));
    expect(Object.keys(EXEMPT).filter((file) => !known.has(file))).toEqual([]);
  });

  it("fires on an image that skips the seam, in each of its forms", () => {
    const seam = 'import { imageSrc } from "@/lib/image-src";\n';
    const img = "export function Logo({ src }: { src: string }) {\n  return <img src={src} alt=\"\" />;\n}";
    expect(imageSinkProblem("components/logo.tsx", img)).toMatch(/shows images \(an <img> element\) without imageSrc/);
    expect(imageSinkProblem("components/logo.tsx", seam + img.replace("src={src}", "src={imageSrc(src)}"))).toBeNull();
    expect(imageSinkProblem("components/art.tsx", '<picture><source srcSet={tile} media="(max-width: 767px)" /></picture>')).toMatch(/a <source> element/);
    expect(imageSinkProblem("components/probe.tsx", "const probe = new Image();\nprobe.src = url;")).toMatch(/new Image\(\)/);
    expect(imageSinkProblem("components/wash.tsx", "<span style={{ backgroundImage: `url(${portrait})` }} />")).toMatch(/a CSS url\(\)/);
    // Written in two parts, so Tailwind, which reads this file too, never takes it for a class.
    expect(imageSinkProblem("components/mask.tsx", '<span className="[mask-image:' + 'url(/x.svg)]" />')).toMatch(/a CSS url\(\)/);
    // An SVG's own gradient is no image from anywhere.
    expect(imageSinkProblem("components/chart.tsx", "<path fill={`url(#fill-${id})`} stroke={`url(#line-${id})`} />")).toBeNull();
    // A listed file is held to its listing.
    expect(imageSinkProblem("components/install/install-app.tsx", "export const nothing = null;")).toMatch(/shows none: remove it/);
    expect(imageSinkProblem("components/install/install-app.tsx", seam + img)).toMatch(/imports it: remove it/);
  });
});
