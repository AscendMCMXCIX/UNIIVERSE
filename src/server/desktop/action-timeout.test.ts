import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
  How long a desktop's action may run (docs/2.0/decisions/0012-desktop-action-call.md). The server
  gives the action call as long as the web's own pages give an action: the route's maxDuration is
  the root layout's. The shell waits a little longer than that for the answer
  (apps/desktop/src-tauri/src/server.rs, ACTION_TIMEOUT), so it never gives up on an action the
  server is still running and calls a change that went through unanswered. Kept here, in the suite
  CI runs, because the shell's own tests do not run in CI yet (docs/2.0/PLAN.md, D5).
*/

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");
const MAX_DURATION = /export\s+const\s+maxDuration\s*=\s*(\d+)\s*;/;

describe("the action call's time limit", () => {
  it("is the web's own, and the shell waits a little longer for the answer", () => {
    const route = Number(MAX_DURATION.exec(read("src/app/api/desktop/actions/run/route.ts"))?.[1]);
    const pages = Number(MAX_DURATION.exec(read("src/app/layout.tsx"))?.[1]);
    expect(route).toBeGreaterThan(0);
    expect(route).toBe(pages);

    const shell = read("apps/desktop/src-tauri/src/server.rs");
    const timeout = Number(/pub const ACTION_TIMEOUT: Duration = Duration::from_secs\((\d+)\);/.exec(shell)?.[1]);
    expect(timeout).toBeGreaterThan(route);
    expect(timeout - route).toBeLessThanOrEqual(30);
    // The longer limit applies to the endpoint's own path.
    expect(shell).toContain('const ACTIONS: &str = "/api/desktop/actions/";');
    expect(read("apps/desktop/src/platform/server-actions.ts")).toContain('export const ACTION_ENDPOINT = "/api/desktop/actions/run";');
  });
});
