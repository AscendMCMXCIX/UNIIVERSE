import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkResourceUrl } from "@/domain/resource-entry";

/*
  The addresses the desktop shell opens in the system browser (src-tauri/src/links.rs,
  docs/2.0/decisions/0016-window-and-shell.md) are the ones the web accepts for a resource's link
  (checkResourceUrl), with two kinds of exception: up to 2048 bytes where the web allows 300 (rows
  noted "long"), and local and single-label names with a trailing dot, which the shell refuses and
  the web accepts (rows noted "trailing-dot"). The rows are shared with the shell's own test, which
  holds their "shell" column (links.rs, every_shared_row_has_the_shell_s_verdict); this test holds
  their "web" column, and the two rules against each other.
*/

interface Row {
  url: string;
  shell: "app" | "open" | "refuse";
  web: boolean;
  note?: string;
}

const fixture = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../src-tauri/tests/fixtures/external-links.json"), "utf8"),
) as { appOrigins: string[]; rows: Row[] };
const rows = fixture.rows;
/** A row's address as a test's label: long rows run to 2048 characters. */
const label = (row: Row) => (row.url.length > 80 ? `${row.url.slice(0, 80)}… (${row.url.length})` : row.url);

describe("the shell's rule for opening an address and the web's rule for a resource's link", () => {
  it("has the web's own verdict in every row", () => {
    for (const row of rows) expect(checkResourceUrl(row.url).ok, label(row)).toBe(row.web);
  });

  it("opens only addresses the web accepts, except long ones", () => {
    for (const row of rows.filter((r) => r.shell === "open" && r.note !== "long")) expect(row.web, label(row)).toBe(true);
  });

  it("opens every address the web accepts, except trailing-dot local names", () => {
    for (const row of rows.filter((r) => r.web && r.note !== "trailing-dot")) expect(row.shell, label(row)).toBe("open");
  });

  it("has rows of every kind, and for both exceptions", () => {
    for (const shell of ["app", "open", "refuse"] as const) expect(rows.some((r) => r.shell === shell), shell).toBe(true);
    const long = rows.filter((r) => r.note === "long");
    expect(long.length).toBeGreaterThan(0);
    for (const row of long) {
      expect([row.shell, row.web], label(row)).toEqual(["open", false]);
      expect(row.url.length, label(row)).toBeGreaterThan(300);
      expect(new TextEncoder().encode(row.url).length, label(row)).toBeLessThanOrEqual(2048);
    }
    const trailing = rows.filter((r) => r.note === "trailing-dot");
    expect(trailing.length).toBeGreaterThan(0);
    for (const row of trailing) {
      expect([row.shell, row.web], label(row)).toEqual(["refuse", true]);
      expect(new URL(row.url).hostname, label(row)).toMatch(/\.$/);
    }
    expect(fixture.appOrigins).toEqual(["https://tauri.localhost"]);
  });
});
