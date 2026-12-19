import { beforeEach, describe, expect, it, vi } from "vitest";

/*
  The certification account's panel (certification-account.tsx; ADR 0021's D2): the three states'
  words, and which switches whom it draws them for. The browser test (e2e/certification-account.spec.ts)
  goes through Off and On with the server; "Ended" needs the database's clock past the window's end,
  which the browser test's server cannot be given, so its words and its one switch are held here.
*/

const platform = vi.hoisted(() => ({ value: "web" as "web" | "desktop" }));
vi.mock("@/lib/platform", () => ({
  get PLATFORM() {
    return platform.value;
  },
}));
// Rendered here on the server: no router, and no action is called.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/server/actions/certification", () => ({
  createCertificationAccountAction: vi.fn(),
  openCertificationWindowAction: vi.fn(),
  extendCertificationWindowAction: vi.fn(),
  closeCertificationWindowAction: vi.fn(),
}));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CertificationView } from "@/server/auth/certification-account";
import { formatDate, formatDateTime } from "@/lib/format";
import { CertificationControls, CertificationStateWords, CreateCertificationAccount, certificationState } from "./certification-account";

const NOW = new Date(Date.UTC(2026, 11, 19, 12));
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();
const OFF: CertificationView = { state: "off", endsAt: null };
const ON = { state: "on", endsAt: at(7 * 24) } satisfies CertificationView;
const ENDED = { state: "ended", endsAt: at(-3) } satisfies CertificationView;

const SWITCHES = ["certification-switch-on", "certification-extend", "certification-switch-off"] as const;
const controls = (view: CertificationView, viewerIsOwner: boolean) => renderToStaticMarkup(createElement(CertificationControls, { account: { userId: "u1", certification: view }, viewerIsOwner }));
const switchesIn = (html: string) => SWITCHES.filter((id) => html.includes(`data-testid="${id}"`));

beforeEach(() => {
  platform.value = "web";
});

describe("the certification account's state", () => {
  it("is Off, On until its end with the hours left, or Ended and closing at the next housekeeping", () => {
    expect(certificationState(OFF, NOW)).toEqual({ state: "off", words: "Off", tone: "neutral" });
    expect(certificationState(ON, NOW)).toEqual({ state: "on", words: `On until ${formatDateTime(ON.endsAt)}, 168 hours left`, tone: "good" });
    expect(certificationState(ENDED, NOW)).toEqual({ state: "ended", words: `Ended ${formatDate(ENDED.endsAt)}: closing at the next housekeeping`, tone: "warn" });
  });

  it("gives the hours left to the nearest hour, under one as less than an hour, and reads an open window whose end has passed as ended", () => {
    expect(certificationState({ state: "on", endsAt: at(25.2) }, NOW).words).toMatch(/, 25 hours left$/);
    expect(certificationState({ state: "on", endsAt: at(1.4) }, NOW).words).toMatch(/, 1 hour left$/);
    expect(certificationState({ state: "on", endsAt: at(0.6) }, NOW).words).toMatch(/, 1 hour left$/);
    expect(certificationState({ state: "on", endsAt: at(0.4) }, NOW).words).toMatch(/, less than an hour left$/);
    expect(certificationState({ state: "on", endsAt: at(0) }, NOW)).toMatchObject({ state: "ended", tone: "warn" });
    expect(certificationState({ state: "on", endsAt: at(-0.1) }, NOW).words).toBe(`Ended ${formatDate(at(-0.1))}: closing at the next housekeeping`);
  });

  it("reads a window just opened as 168 hours left by a page clock up to a minute either side (useNow moves each minute)", () => {
    for (const seconds of [-59, -1, 0, 1, 59]) {
      expect(certificationState(ON, new Date(NOW.getTime() + seconds * 1000)).words, `${seconds}s`).toMatch(/, 168 hours left$/);
    }
  });

  it("is drawn in words alone: never a number of sessions", () => {
    for (const view of [OFF, ON, ENDED]) {
      const html = renderToStaticMarkup(createElement(CertificationStateWords, { view }));
      expect(html).toContain('data-testid="certification-state"');
      expect(html).not.toMatch(/sessions?/i);
    }
  });
});

describe("the certification account's switches", () => {
  it("are the Owner's on the website: Switch on while off; Extend and Switch off while on; Switch off once ended", () => {
    expect(switchesIn(controls(OFF, true))).toEqual(["certification-switch-on"]);
    expect(switchesIn(controls(ON, true))).toEqual(["certification-extend", "certification-switch-off"]);
    expect(switchesIn(controls(ENDED, true))).toEqual(["certification-switch-off"]);
    expect(controls(ON, true)).toContain("Extend by 7 days");
    expect(controls(OFF, true)).toContain("Switch on for certification");
    expect(controls(ENDED, true)).toContain("Switch off now");
  });

  it("are not drawn for an administrator, who reads that the Owner switches it", () => {
    for (const view of [OFF, ON, ENDED]) {
      const html = controls(view, false);
      expect(switchesIn(html)).toEqual([]);
      expect(html).toContain('data-testid="certification-owner-only"');
    }
  });

  it("are not drawn in the desktop app, even for the Owner: their actions are the website's alone", () => {
    platform.value = "desktop";
    for (const view of [OFF, ON, ENDED]) {
      const html = controls(view, true);
      expect(switchesIn(html)).toEqual([]);
      expect(html).toContain('data-testid="certification-website-only"');
    }
    expect(renderToStaticMarkup(createElement(CreateCertificationAccount))).toBe("");
  });

  it("show no notes and no password until switching on answers", () => {
    const html = controls(OFF, true);
    expect(html).not.toContain('data-testid="certification-notes"');
    expect(html).not.toContain("Password:");
  });

  it("include Create for the Owner on the website, at the Add account sheet's foot", () => {
    const html = renderToStaticMarkup(createElement(CreateCertificationAccount));
    expect(html).toContain('data-testid="certification-create-button"');
    expect(html).toContain("Create the certification account");
  });
});
