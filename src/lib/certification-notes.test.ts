import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CERTIFICATION_NOTES } from "./certification-notes";

/*
  docs/2.0/CERTIFICATION.md gives the Owner the text for Partner Center's "Notes for certification"
  (ADR 0021's D2; ADR 0030), under its heading "The notes for certification", in a text block. The
  Owner's panel copies the same text from CERTIFICATION_NOTES, with its places filled. This holds
  the two equal, places included, so the document never shows notes the panel does not copy. Both
  stay a draft until phase 16 checks them against the built app.
*/

const ROOT = path.resolve(__dirname, "../..");
const DOCUMENT = "docs/2.0/CERTIFICATION.md";
const HEADING = "## The notes for certification";

/** The first text block after `marker` in `doc`, its lines as written; "" when there is none. */
function textBlockAfter(doc: string, marker: string): string {
  const from = doc.indexOf(marker);
  if (from < 0) return "";
  return /^```text\n([\s\S]*?)\n```$/m.exec(doc.slice(from))?.[1] ?? "";
}

describe("the notes for certification in docs/2.0/CERTIFICATION.md", () => {
  it("are CERTIFICATION_NOTES exactly, as the Owner's panel copies them", () => {
    const file = path.join(ROOT, DOCUMENT);
    expect(existsSync(file), DOCUMENT).toBe(true);
    expect(textBlockAfter(readFileSync(file, "utf8"), HEADING)).toBe(CERTIFICATION_NOTES);
  });
});
