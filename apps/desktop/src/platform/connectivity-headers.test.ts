import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/*
  ADR 0022 (docs/2.0/decisions/0022-connectivity-required.md): the desktop requires the internet,
  its local copy is a cache that holds nothing the server does not have, nothing waits on the device,
  and there is no outbox. Its amendments to the local copy's headers, #92 to #94, are held here in
  their own words (a header's wrapping aside), so a header that drifts from them shows here: a
  decision changes only through a new record.
*/

const source = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
/** Comment text on one line: a doc comment's leading asterisks and the wrapping removed. */
const flat = (text: string) => text.replace(/^[ \t]*\*(?!\/)[ \t]?/gm, "").replace(/\s+/g, " ").trim();
/** The paragraphs of a module's leading comment, each on one line. */
const headerParagraphs = (file: string) => (/^\/\*([\s\S]*?)\*\//.exec(source(file))?.[1] ?? "").split(/\n\s*\n/).map(flat);

describe("ADR 0022's amendments to the local copy's headers", () => {
  it("#92: db-prepare.ts says why deleting the copy loses no work in the amendment's words, as a paragraph of its own", () => {
    expect(headerParagraphs("./db-prepare.ts")).toContain(
      "The copy holds nothing the server does not have, so deleting it never loses work: the desktop requires the connection, and no change waits on the device (docs/2.0/decisions/0022-connectivity-required.md).",
    );
  });

  it("#93: deleteCopy's contract leaves IndexedDB and localStorage (the recovery log) as they are", () => {
    expect(flat(source("./copy-files.ts"))).toContain("other files and directories of the root, IndexedDB and localStorage (the recovery log) are left as they are.");
  });

  it("#94: copy-lifecycle.ts says why the copy holds nothing the server does not have", () => {
    expect(flat(source("./copy-lifecycle.ts"))).toContain("the copy holds nothing the server does not have (its session is read-only, and no change waits on the device: ADR 0022)");
  });

  it("names no outbox in any of the three: nothing is queued on the device", () => {
    for (const file of ["./db-prepare.ts", "./copy-files.ts", "./copy-lifecycle.ts"]) expect(source(file), file).not.toMatch(/outbox/i);
  });
});
