import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BRANDING, type Branding } from "@/domain/branding";
import type { Platform } from "@/lib/platform";

/*
  The name shown where Branding cannot be read (fallback-name.ts; PLAN-phase8 8r, Q2 and Q4): the
  website's neutral "Team Hub", and on the desktop the installation's name, which its build writes in
  (__UNIIVERSE_INSTALLATION_NAME__). A signed-out desktop reads no Branding (its copy refuses every
  read), so the sign-in and the privacy notice show the installation's name, and never the neutral
  one. The branch is tested at both values of the flag (src/lib/platform.test.ts, ADR 0013).
*/

const platform = vi.hoisted(() => ({ current: "web" as Platform }));
const stored = vi.hoisted(() => ({ branding: null as Branding | null }));

vi.mock("@/lib/platform", () => ({
  get PLATFORM() {
    return platform.current;
  },
}));
vi.mock("@/server/bootstrap", () => ({ getAppDb: async () => ({}) }));
vi.mock("@/server/repositories/branding", () => ({
  getBranding: async () => {
    if (!stored.branding) throw new Error("the database cannot be read");
    return stored.branding;
  },
}));

const { fallbackBranding, fallbackProductName } = await import("./fallback-name");
const { BrandFrame } = await import("@/components/auth/brand-frame");
const { default: PrivacyPage } = await import("@/app/privacy/page");

const INSTALLATION = "__UNIIVERSE_INSTALLATION_NAME__";

/** The text a server component's element tree holds, in order. */
function textOf(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) return textOf((node as { props: { children?: unknown } }).props.children);
  return "";
}

/** What the sign-in's frame is given: the branding it draws, and its eyebrow. */
async function signInFrame(): Promise<{ branding: Branding; eyebrow: string }> {
  const element = (await BrandFrame({ eyebrow: (b) => b.productName.toUpperCase(), children: null })) as { props: { branding: Branding; eyebrow: string } };
  return { branding: element.props.branding, eyebrow: element.props.eyebrow };
}

beforeEach(() => {
  platform.current = "web";
  stored.branding = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("on the website", () => {
  it("is the neutral name, and the installation's name is never read", async () => {
    // Read, the define would throw here: the website's build has none.
    Object.defineProperty(globalThis, INSTALLATION, {
      configurable: true,
      get() {
        throw new Error("the website read the desktop's installation name");
      },
    });
    try {
      expect(fallbackProductName()).toBe("Team Hub");
      expect(fallbackBranding()).toBe(DEFAULT_BRANDING);
      expect(await signInFrame()).toEqual({ branding: DEFAULT_BRANDING, eyebrow: "TEAM HUB" });
      expect(textOf(await PrivacyPage())).toContain("Team Hub is a private app for one League of Legends team.");
    } finally {
      delete (globalThis as Record<string, unknown>)[INSTALLATION];
    }
  });

  it("gives way to Branding's own names once they can be read", async () => {
    stored.branding = { ...DEFAULT_BRANDING, productName: "Northwind Esports", shortName: "NORTHWIND" };
    expect(await signInFrame()).toEqual({ branding: stored.branding, eyebrow: "NORTHWIND ESPORTS" });
    expect(textOf(await PrivacyPage())).toContain("Northwind Esports is a private app");
  });
});

describe("on the desktop", () => {
  beforeEach(() => {
    platform.current = "desktop";
    vi.stubGlobal(INSTALLATION, "UNIIVERSE");
  });

  it("is the installation's name, in every name Branding gives, with Branding's other defaults", () => {
    expect(fallbackProductName()).toBe("UNIIVERSE");
    expect(fallbackBranding()).toEqual({ ...DEFAULT_BRANDING, productName: "UNIIVERSE", teamName: "UNIIVERSE", shortName: "UNIIVERSE" });
  });

  it("names the signed-out sign-in and privacy notice, which read no Branding (Q2)", async () => {
    const frame = await signInFrame();
    expect(frame.eyebrow).toBe("UNIIVERSE");
    expect(frame.branding.shortName).toBe("UNIIVERSE");
    const notice = textOf(await PrivacyPage());
    expect(notice).toContain("UNIIVERSE is a private app for one League of Legends team.");
    expect(notice).not.toMatch(/team hub/i);
  });

  it("keeps to Branding's limits, as a stored name would (src/domain/branding.ts, parseBranding)", () => {
    vi.stubGlobal(INSTALLATION, "  A very long installation name for one League team, far past every limit  ");
    const branding = fallbackBranding();
    expect(branding.productName).toBe("A very long installation name for one Le");
    expect(branding.productName).toHaveLength(40);
    expect(branding.shortName).toBe("A VERY LONG IN");
    expect(fallbackProductName()).toBe(branding.productName);
  });

  it("still gives way to Branding's own names once they can be read", async () => {
    stored.branding = { ...DEFAULT_BRANDING, productName: "Northwind Esports", shortName: "NORTHWIND" };
    expect((await signInFrame()).eyebrow).toBe("NORTHWIND ESPORTS");
    expect(textOf(await PrivacyPage())).toContain("Northwind Esports is a private app");
  });
});
