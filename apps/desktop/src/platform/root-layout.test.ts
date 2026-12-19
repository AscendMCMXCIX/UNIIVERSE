import { createElement, isValidElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_INSTALLATION_NAME } from "../../build/installation-name.ts";

/*
  The name the desktop shows where Branding cannot be read (Q2, Q4): the installation's, which the
  build writes in (__UNIIVERSE_INSTALLATION_NAME__: vite.config.ts, and vitest.config.ts here), never
  the web's neutral "Team Hub". The window's title is the first place it shows: rootMetadata, the
  desktop's root layout, reads Branding from the copy, which a signed-out start refuses. The flag is
  "desktop" here, as the desktop's build swaps it in (src/platform/platform.ts).
*/

const branding = vi.hoisted(() => ({ name: null as string | null }));

vi.mock("@/lib/platform", () => ({ PLATFORM: "desktop" }));
vi.mock("./bootstrap", () => ({ getAppDb: async () => ({}) }));
vi.mock("@/server/repositories/branding", () => ({
  getBranding: async () => {
    if (branding.name === null) throw new Error("the copy refuses every read while signed out");
    return { productName: branding.name };
  },
}));

const { default: DesktopRootLayout, rootMetadata } = await import("./root-layout");
const { ActionRefusals } = await import("./action-refusals");
const { fallbackProductName } = await import("@/lib/fallback-name");

beforeEach(() => {
  branding.name = null;
});

describe("the installation's name in the desktop's build", () => {
  it("is the build's define: the default the shell is named by", () => {
    expect(__UNIIVERSE_INSTALLATION_NAME__).toBe(DEFAULT_INSTALLATION_NAME);
    expect(fallbackProductName()).toBe(DEFAULT_INSTALLATION_NAME);
  });

  it("titles the window when Branding cannot be read", async () => {
    expect(await rootMetadata()).toEqual({ title: { default: DEFAULT_INSTALLATION_NAME, template: `%s · ${DEFAULT_INSTALLATION_NAME}` } });
  });

  it("gives way to Branding's own name once Branding can be read, as on the web", async () => {
    branding.name = "Northwind Esports";
    expect(await rootMetadata()).toEqual({ title: { default: "Northwind Esports", template: "%s · Northwind Esports" } });
  });
});

describe("the desktop's root layout", () => {
  it("renders the page, the toasts, the old-storage clean-up and the certification account's refusals (8v)", () => {
    const tree = DesktopRootLayout({ children: "the page" }) as { props: { children: unknown[] } };
    const names = tree.props.children.map((child) => (typeof child === "string" ? child : ((child as { type: { name: string } }).type.name)));
    expect(names).toEqual(["the page", "Toaster", "LegacyStorageCleanup", "ActionRefusals"]);
    expect(tree.props.children.some((child) => (child as { type?: unknown }).type === ActionRefusals)).toBe(true);
  });

  it("keeps the desktop's own client part for React: the router does not call it as a server component, so its hook is its own (8v)", async () => {
    // The root layout's children pass through the router's resolver, which calls every component
    // function not registered as a client component (src/router/resolve.tsx); called there, its
    // hook ran as the router's own, and a later render of the router failed on the hooks' order.
    const { resolveNode } = await import("../router/resolve");
    const resolved = await resolveNode(createElement(ActionRefusals));
    expect(isValidElement(resolved) && resolved.type === ActionRefusals).toBe(true);
  });
});
