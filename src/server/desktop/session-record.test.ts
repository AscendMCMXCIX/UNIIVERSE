import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
  ADR 0030 (docs/2.0/decisions/0030-desktop-sign-in-and-sessions.md) states facts of the shell's
  code that a reader judges the sign-in and the start by: each request's time limit, and which
  answers let a token go with no end sent for it. These read the shell's code, so the record keeps
  up with it (RV-E-A2, RV-E-A4: the record had given every session request 60 s, and named
  `account-ended` alone).
*/

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");
const adr = () => read("docs/2.0/decisions/0030-desktop-sign-in-and-sessions.md");
const bullet = (text: string, title: string) => {
  const line = text.split("\n").find((l) => l.startsWith(`- **${title}**`));
  expect(line, `ADR 0030's "${title}" bullet`).toBeDefined();
  return line as string;
};

function seconds(source: string, pattern: RegExp, what: string): number {
  const found = pattern.exec(source)?.[1];
  expect(found, what).toBeDefined();
  return Number(found);
}

describe("ADR 0030 against the shell's code", () => {
  it("gives each request the time limit the shell gives it", () => {
    const server = read("apps/desktop/src-tauri/src/server.rs");
    const constant = (name: string) => seconds(server, new RegExp(`pub const ${name}: Duration = Duration::from_secs\\((\\d+)\\);`), name);
    const defaults = /impl Default for Timeouts \{[\s\S]*?\n\}/.exec(server)?.[0] ?? "";
    const field = (name: string) => seconds(defaults, new RegExp(`\\b${name}: Duration::from_secs\\((\\d+)\\),`), `Timeouts::default's ${name}`);
    // The fields that name a constant name these ones.
    for (const [name, value] of [["action", "ACTION_TIMEOUT"], ["image", "IMAGE_TIMEOUT"], ["branding", "BRANDING_TIMEOUT"]]) {
      expect(defaults, `Timeouts::default's ${name}`).toContain(`${name}: ${value},`);
    }

    const network = bullet(adr(), "The network.");
    for (const limit of [
      `a sign-in ${field("sign_in")} s`,
      `the session check (the refresh and the end check) ${field("refresh")} s`,
      `the server's end ${field("end")} s`,
      `an action ${constant("ACTION_TIMEOUT")} s`,
      `a picture ${constant("IMAGE_TIMEOUT")} s`,
      `the branding ${constant("BRANDING_TIMEOUT")} s`,
      `any other ${constant("REQUEST_TIMEOUT")} s`,
      `a connection must be made within ${field("connect")} s`,
      `gives up after ${field("refresh")} s`,
    ]) {
      expect(network).toContain(limit);
    }
    // The sign-in waits on the pending end for the end's own limit.
    expect(read("apps/desktop/src-tauri/src/commands.rs")).toContain("tokio::time::timeout(server.timeouts().end, send_pending_ends(host))");
    expect(bullet(adr(), "Sign-in")).toContain(`waiting at most the end's ${field("end")} s`);
  });

  it("names every answer that lets a token go with no end sent for it", () => {
    const commands = read("apps/desktop/src-tauri/src/commands.rs");
    // `account-ended` takes the token (end_account); `Keep::Nothing` ends a record keeping none.
    expect(commands).toContain("let removed = matches!(sessions.take_if(sent).await, Ok(true));");
    const nothing = commands.split("Keep::Nothing").length - 1;
    expect(nothing, "the shell's Keep::Nothing callers: each needs its sentence in ADR 0030").toBe(1);
    expect(commands).toMatch(/\/\/ Another account's session \(P8\): this one ends, keeping no token\.\s+Ok\(_\) => \{\s+if matches!\(\s+sessions\.forget_if\(&token, now, Keep::Nothing\)/);

    const thread = bullet(adr(), "One credential thread");
    expect(thread).toContain("Of the 401s, only `account-ended` deletes a token, and only the token that was sent.");
    expect(thread).toContain("A refresh's 200 that names another account ends the record and keeps no token");
  });
});
