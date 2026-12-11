import { describe, expect, it } from "vitest";
import { inAppTarget, sameApp, type ClickLike } from "./link-target";

/*
  Which clicks the router keeps in the window (link-target.ts), on stand-ins for the DOM: only a link
  to one of the app's own pages that asks for a new window. Above all, a link anywhere else is never
  taken: it keeps the browser's default, which the shell refuses or hands to the system browser
  (src-tauri/src/links.rs), so the window itself never goes to another origin. The browser tests click
  real links (e2e/links.spec.ts).
*/

const HERE = "http://127.0.0.1:4318/team?view=week";
/** The shell's own origins: WebView2 on Windows, WebKitGTK elsewhere. */
const SHELLS = ["https://tauri.localhost/team", "tauri://localhost/team"];

/** A link element with these attributes; the click lands on a child of it unless `direct`. */
function link(attributes: Record<string, string>, direct = false) {
  const element = {
    getAttribute: (name: string) => attributes[name] ?? null,
    hasAttribute: (name: string) => name in attributes,
  };
  const matches = (selector: string) => selector === "a[href], area[href]" && "href" in attributes;
  const self = { closest: (selector: string) => (matches(selector) ? element : null) };
  return direct ? self : { closest: (selector: string) => self.closest(selector) };
}

function click(target: unknown, overrides: Partial<ClickLike> = {}): ClickLike {
  return { type: "click", button: 0, defaultPrevented: false, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target, ...overrides };
}

const opened = (event: ClickLike, here = HERE) => inAppTarget(event, here)?.href ?? null;

describe("a link to one of the app's own pages", () => {
  it("opens in this window when it asks for a new one: by its target, a modifier or the middle button", () => {
    const players = "http://127.0.0.1:4318/players";
    for (const target of ["_blank", "_BLANK", " _blank ", "preview", "_top", "_parent"]) expect(opened(click(link({ href: "/players", target })))).toBe(players);
    expect(opened(click(link({ href: "/players" }), { ctrlKey: true }))).toBe(players);
    expect(opened(click(link({ href: "/players" }), { metaKey: true }))).toBe(players);
    expect(opened(click(link({ href: "/players" }), { shiftKey: true }))).toBe(players);
    expect(opened(click(link({ href: "/players" }), { type: "auxclick", button: 1 }))).toBe(players);
    // Where a browser reports the middle button as a click.
    expect(opened(click(link({ href: "/players" }), { button: 1 }))).toBe(players);
    // On the link itself, as on its children.
    expect(opened(click(link({ href: "/players", target: "_blank" }, true)))).toBe(players);
  });

  it("keeps its query and fragment, and is resolved against the page's own address", () => {
    expect(opened(click(link({ href: "/players/abc?tab=roles#history", target: "_blank" })))).toBe("http://127.0.0.1:4318/players/abc?tab=roles#history");
    expect(opened(click(link({ href: "?view=month", target: "_blank" })))).toBe("http://127.0.0.1:4318/team?view=month");
    expect(opened(click(link({ href: "schedule", target: "_blank" }), {}), "http://127.0.0.1:4318/admin/people")).toBe("http://127.0.0.1:4318/admin/schedule");
    expect(opened(click(link({ href: "http://127.0.0.1:4318/public", target: "_blank" })))).toBe("http://127.0.0.1:4318/public");
  });

  it("works on the shell's own origins, the custom tauri: scheme included", () => {
    for (const here of SHELLS) {
      const expected = here.replace("/team", "/public");
      expect(opened(click(link({ href: "/public", target: "_blank" })), here)).toBe(expected);
      expect(opened(click(link({ href: "/public" }), { type: "auxclick", button: 1 }), here)).toBe(expected);
      expect(opened(click(link({ href: expected }), { ctrlKey: true }), here)).toBe(expected);
    }
  });

  it("is left alone when it does not ask for a new window, or another part has handled it", () => {
    expect(opened(click(link({ href: "/players" })))).toBeNull();
    expect(opened(click(link({ href: "/players", target: "" })))).toBeNull();
    expect(opened(click(link({ href: "/players", target: "_self" })))).toBeNull();
    expect(opened(click(link({ href: "/players", target: "_blank" }), { defaultPrevented: true }))).toBeNull();
    expect(opened(click(link({ href: "/players" }), { type: "auxclick", button: 1, defaultPrevented: true }))).toBeNull();
  });

  it("is left alone for Alt (a download), a download link, and buttons that do not open links", () => {
    expect(opened(click(link({ href: "/players", target: "_blank" }), { altKey: true }))).toBeNull();
    expect(opened(click(link({ href: "/players" }), { altKey: true, ctrlKey: true }))).toBeNull();
    expect(opened(click(link({ href: "/export.json", download: "" }), { ctrlKey: true }))).toBeNull();
    expect(opened(click(link({ href: "/players", target: "_blank", download: "players.csv" })))).toBeNull();
    for (const button of [2, 3, 4]) {
      expect(opened(click(link({ href: "/players", target: "_blank" }), { type: "auxclick", button }))).toBeNull();
      expect(opened(click(link({ href: "/players", target: "_blank" }), { button }))).toBeNull();
    }
    // An auxclick is never the primary button's, and other events are not clicks.
    expect(opened(click(link({ href: "/players", target: "_blank" }), { type: "auxclick", button: 0 }))).toBeNull();
    expect(opened(click(link({ href: "/players", target: "_blank" }), { type: "mousedown" }))).toBeNull();
  });

  it("is not found where there is no link, or the link has no address", () => {
    expect(opened(click(link({ target: "_blank" }), { ctrlKey: true }))).toBeNull();
    expect(opened(click({ closest: () => null }, { ctrlKey: true }))).toBeNull();
    for (const target of [null, undefined, "text", { nodeType: 9 }]) expect(opened(click(target, { ctrlKey: true }))).toBeNull();
  });
});

describe("a link anywhere else", () => {
  const elsewhere = [
    "https://www.op.gg/summoners/euw/someone",
    "https://example.invalid/team",
    "http://127.0.0.1:4319/team",
    "https://127.0.0.1:4318/team",
    "http://localhost:4318/team",
    "//example.invalid/team",
    "\\\\example.invalid\\team",
    "/\\example.invalid/team",
    "data:text/html,<p>hi</p>",
    "javascript:alert(1)",
    "mailto:someone@example.invalid",
    "about:blank",
    "file:///C:/Windows/notepad.exe",
    "blob:http://127.0.0.1:4318/0b6d1c7e-6a5e-4f0e-9a51-2f6f2c1d3e4f",
    "http://[::1",
  ];

  it("is never taken, whatever it asks for: the browser's default stays, for the shell to refuse or hand on", () => {
    for (const href of elsewhere) {
      for (const overrides of [{}, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { type: "auxclick", button: 1 }]) {
        expect(opened(click(link({ href, target: "_blank" }), overrides)), `${href} ${JSON.stringify(overrides)}`).toBeNull();
        expect(opened(click(link({ href }), overrides)), `${href} ${JSON.stringify(overrides)}`).toBeNull();
      }
    }
  });

  it("is never taken on the shell's own origins either, a blob: address of the app's own included", () => {
    const shells: Record<string, string[]> = {
      "https://tauri.localhost/team": [
        "https://tauri.localhost.example.invalid/x",
        "https://tauri.localhost:8443/x",
        "http://tauri.localhost/x",
        "https://someone@tauri.localhost/x",
        "tauri://localhost/x",
        "blob:https://tauri.localhost/0b6d1c7e",
        "data:,x",
      ],
      "tauri://localhost/team": [
        "tauri://localhost.example.invalid/x",
        "tauri://localhost:1/x",
        "tauri://someone@localhost/x",
        "https://tauri.localhost/x",
        "http://localhost/x",
        "blob:tauri://localhost/0b6d1c7e",
        "data:,x",
      ],
    };
    for (const [here, hrefs] of Object.entries(shells)) {
      for (const href of hrefs) {
        for (const overrides of [{}, { ctrlKey: true }, { type: "auxclick", button: 1 }]) expect(opened(click(link({ href, target: "_blank" }), overrides), here), `${here} ${href}`).toBeNull();
      }
    }
  });
});

describe("sameApp", () => {
  it("is the page's own scheme, host and port, with no credentials", () => {
    const page = new URL(HERE);
    expect(sameApp(new URL("http://127.0.0.1:4318/x?y#z"), page)).toBe(true);
    expect(sameApp(new URL("http://127.0.0.1:4319/x"), page)).toBe(false);
    expect(sameApp(new URL("https://127.0.0.1:4318/x"), page)).toBe(false);
    expect(sameApp(new URL("http://someone:secret@127.0.0.1:4318/x"), page)).toBe(false);
    expect(sameApp(new URL("blob:http://127.0.0.1:4318/x"), page)).toBe(false);
    expect(sameApp(new URL("tauri://localhost/x"), new URL("tauri://localhost/team"))).toBe(true);
    expect(sameApp(new URL("https://tauri.localhost/x"), new URL("https://tauri.localhost:443/team"))).toBe(true);
  });

  it("gives a page with no host no pages of its own", () => {
    for (const page of ["data:,y", "about:blank", "blob:http://127.0.0.1:4318/x", "file:///C:/app/index.html"]) {
      expect(sameApp(new URL(page), new URL(page)), page).toBe(false);
      expect(sameApp(new URL("data:,x"), new URL(page)), page).toBe(false);
    }
  });
});
