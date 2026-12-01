import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { NEW_VERSION_RELOAD_KEY, NEW_VERSION_RELOAD_PAUSE_MS, claimReload, countsAsTyping, fromEarlierVersion, type TypingField } from "./new-version";

/*
  A page open across a deploy (components/new-version.tsx): the error Next throws when the server
  no longer knows the page's Server Action is recognised, nothing else is, and the reload it leads
  to is guarded against loops; which typing makes it ask first. The browser side (the reload itself, the leave-page question) is in
  e2e/new-version.spec.ts.
*/

function memory(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), get: (k: string) => m.get(k) };
}

describe("fromEarlierVersion", () => {
  it("is Next's UnrecognizedActionError, as the router throws it", () => {
    expect(fromEarlierVersion(new UnrecognizedActionError('Server Action "abc" was not found on the server.'))).toBe(true);
  });

  it("is the same error from another copy of Next's class (by its name)", () => {
    const e = new Error("not found");
    e.name = "UnrecognizedActionError";
    expect(fromEarlierVersion(e)).toBe(true);
  });

  it("is no other error, even one with the same words", () => {
    expect(fromEarlierVersion(new Error('Server Action "abc" was not found on the server.'))).toBe(false);
    expect(fromEarlierVersion(new TypeError("Failed to fetch"))).toBe(false);
    expect(fromEarlierVersion("UnrecognizedActionError")).toBe(false);
    expect(fromEarlierVersion({ name: "UnrecognizedActionError" })).toBe(false);
    expect(fromEarlierVersion(undefined)).toBe(false);
    expect(fromEarlierVersion(null)).toBe(false);
  });
});

describe("claimReload", () => {
  const now = Date.UTC(2026, 10, 30, 12);

  it("allows the first reload and remembers when", () => {
    const s = memory();
    expect(claimReload(s, now)).toBe(true);
    expect(s.get(NEW_VERSION_RELOAD_KEY)).toBe(String(now));
  });

  it("refuses a second within the pause (a page failing the same way as it loads), and allows one after it", () => {
    const s = memory();
    expect(claimReload(s, now)).toBe(true);
    expect(claimReload(s, now + 5_000)).toBe(false);
    expect(claimReload(s, now + NEW_VERSION_RELOAD_PAUSE_MS - 1)).toBe(false);
    // The refusal does not move the mark: a deploy a minute later reloads again.
    expect(s.get(NEW_VERSION_RELOAD_KEY)).toBe(String(now));
    expect(claimReload(s, now + NEW_VERSION_RELOAD_PAUSE_MS)).toBe(true);
  });

  it("refuses a mark just ahead of the clock (the clock set back) as recent", () => {
    expect(claimReload(memory({ [NEW_VERSION_RELOAD_KEY]: String(now + 10_000) }), now)).toBe(false);
  });

  it("allows a reload over a mark that is not a time", () => {
    expect(claimReload(memory({ [NEW_VERSION_RELOAD_KEY]: "not a time" }), now)).toBe(true);
  });

  it("never reloads without storage: a loop could not be stopped", () => {
    expect(claimReload(null, now)).toBe(false);
    const reading = { getItem: () => { throw new Error("blocked"); }, setItem: () => undefined };
    expect(claimReload(reading, now)).toBe(false);
    const writing = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
    expect(claimReload(writing, now)).toBe(false);
  });
});

describe("countsAsTyping", () => {
  /** A field as the browser gives it: the tag in capitals, the input's type ("text" when it names none), its role attribute. */
  const field = (tagName: string, { type, role, editable = false }: { type?: string; role?: string; editable?: boolean } = {}): TypingField => ({
    tagName,
    type: tagName === "INPUT" ? (type ?? "text") : type,
    isContentEditable: editable,
    getAttribute: (name: string) => (name === "role" ? (role ?? null) : null),
  });

  it("counts text the member typed into a text field, a text area or an editable block", () => {
    expect(countsAsTyping(field("INPUT"))).toBe(true);
    expect(countsAsTyping(field("INPUT", { type: "email" }))).toBe(true);
    expect(countsAsTyping(field("TEXTAREA"))).toBe(true);
    expect(countsAsTyping(field("DIV", { editable: true }))).toBe(true);
  });

  it("does not count a search box: type=search, or a text field that is a combobox or a searchbox (the champion and member finders)", () => {
    expect(countsAsTyping(field("INPUT", { type: "search" }))).toBe(false);
    expect(countsAsTyping(field("INPUT", { type: "text", role: "combobox" }))).toBe(false);
    expect(countsAsTyping(field("INPUT", { role: "searchbox" }))).toBe(false);
    expect(countsAsTyping(field("DIV", { editable: true, role: "searchbox" }))).toBe(false);
  });

  it("does not count controls that hold no typing", () => {
    expect(countsAsTyping(field("INPUT", { type: "checkbox" }))).toBe(false);
    expect(countsAsTyping(field("INPUT", { type: "range" }))).toBe(false);
    expect(countsAsTyping(field("BUTTON", { role: "combobox" }))).toBe(false);
    expect(countsAsTyping(field("DIV"))).toBe(false);
  });
});

describe("where it is wired", () => {
  it("the root layout mounts the listener, on every page", () => {
    expect(readFileSync("src/app/layout.tsx", "utf8")).toMatch(/<NewVersionReload \/>/);
  });

  it("every error page of the app draws PageError, which reloads for a new version", () => {
    const pages: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/^(global-)?error\.tsx$/.test(f)) pages.push(p);
      }
    };
    walk("src/app");
    expect(pages.length).toBeGreaterThan(0);
    for (const p of pages) expect(readFileSync(p, "utf8"), p).toMatch(/<PageError\b/);
    expect(readFileSync("src/components/ui/page-error.tsx", "utf8")).toMatch(/fromEarlierVersion\(error\)[\s\S]*reloadForNewVersion\(\)/);
  });
});
