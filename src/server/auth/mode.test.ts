import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { missingProductionSetup, requiresAccounts } from "./mode";

const root = path.resolve(__dirname, "../../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

describe("deployment mode", () => {
  it("stays open only for local development and local demo servers", () => {
    expect(requiresAccounts({ NODE_ENV: "development" })).toBe(false);
    expect(requiresAccounts({ NODE_ENV: "production" })).toBe(false);
    expect(requiresAccounts({ NODE_ENV: "development", DATABASE_URL: "postgres://x" })).toBe(false);
  });
  it("requires accounts on every Vercel deployment, including previews, and on any production server with a real database", () => {
    expect(requiresAccounts({ NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production", DATABASE_URL: "postgres://x" })).toBe(true);
    expect(requiresAccounts({ NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview", DATABASE_URL: "postgres://x" })).toBe(true);
    expect(requiresAccounts({ NODE_ENV: "production", VERCEL: "1" })).toBe(true);
    expect(requiresAccounts({ NODE_ENV: "production", DATABASE_URL: "postgres://x" })).toBe(true);
  });
  it("honours the explicit flag in both directions off Vercel", () => {
    expect(requiresAccounts({ NODE_ENV: "development", UNIIVERSE_REQUIRE_AUTH: "true" })).toBe(true);
    expect(requiresAccounts({ NODE_ENV: "production", DATABASE_URL: "postgres://x", UNIIVERSE_REQUIRE_AUTH: "false" })).toBe(false);
  });
  it("never opens a Vercel deployment, whatever the flag says", () => {
    expect(requiresAccounts({ NODE_ENV: "production", VERCEL: "1", UNIIVERSE_REQUIRE_AUTH: "false" })).toBe(true);
    expect(requiresAccounts({ NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview", UNIIVERSE_REQUIRE_AUTH: "false" })).toBe(true);
  });
  it("names what a production deployment still lacks", () => {
    expect(missingProductionSetup({ NODE_ENV: "production", VERCEL: "1" })).toEqual(["DATABASE_URL", "UNIIVERSE_AUTH_SECRET"]);
    expect(missingProductionSetup({ NODE_ENV: "production", VERCEL: "1", DATABASE_URL: "postgres://x", UNIIVERSE_AUTH_SECRET: "s" })).toEqual([]);
    expect(missingProductionSetup({ NODE_ENV: "development" })).toEqual([]);
  });
  // UNIIVERSE_AUTH_SECRET keys the erasure records (src/server/privacy/tokens.ts). Sessions are random
  // tokens stored as hashes and use no secret (src/server/auth/sessions.ts). Calling it a session
  // signer invites replacing it to sign everyone out, which would make every earlier erasure record
  // unusable (docs/BACKUPS.md), so the label and the setup notes say what it does.
  it("describes UNIIVERSE_AUTH_SECRET as the erasure records' key, never as signing sessions", () => {
    const signsSessions = /sign(s|ing)?\s+(login\s+)?sessions?|session signing/i;
    const label = /key: "UNIIVERSE_AUTH_SECRET", label: "([^"]+)"/.exec(read("src/app/(admin)/admin/system/page.tsx"))?.[1];
    expect(label).toMatch(/erasure/i);
    expect(label).not.toMatch(signsSessions);
    const env = read(".env.example").split("\n");
    const at = env.findIndex((line) => line.startsWith("UNIIVERSE_AUTH_SECRET="));
    const note = env.slice(0, at).reverse().filter((_, i, above) => above.slice(0, i + 1).every((line) => line.startsWith("#"))).reverse().join(" ");
    expect(note).toMatch(/erasure/i);
    expect(note).not.toMatch(signsSessions);
    const row = read("docs/DEPLOYMENT.md").split("\n").find((line) => line.trimStart().startsWith("| `UNIIVERSE_AUTH_SECRET`"));
    expect(row).toMatch(/erasure/i);
    expect(row).not.toMatch(signsSessions);
  });
});
