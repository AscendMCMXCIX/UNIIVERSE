// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RiotAccountRecord } from "@/server/accounts/repository";
import { canManageRiotAccounts } from "@/server/auth/permissions";
import { sessionFromUser } from "@/server/auth/session-record";
import { DesktopActionError } from "./server-actions";
import { readSession } from "./session-snapshot";

/*
  RV-X-B4: the website's Retry sync (src/components/team/riot-accounts-panel.tsx), whose action call
  rejects on the desktop for anything but an answer (server-actions.ts: offline, no answer, signed
  out, ...), as a server action's does on the web when its request fails. The panel's buttons, which
  one busy state holds, are free again once it rejects, and the rejection still reaches the page's
  handler of unhandled rejections (ActionRefusals, action-refusals.tsx), as before.

  The certification account is offered neither this button nor the profile's Refresh: both need the
  player's own account or one that manages Riot accounts (profile-sections.tsx, refreshFor; the
  panel's `editable`, canManageRiotAccounts), and the account has no player and its four views alone,
  in the desktop's reading of its snapshot as on the server.
*/

const { sync, toast } = vi.hoisted(() => ({
  sync: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/server/actions/accounts", () => ({
  addPlayerAccountAction: vi.fn(),
  changeRiotIdAction: vi.fn(),
  removePlayerAccountAction: vi.fn(),
  reorderAccountsAction: vi.fn(),
  setMainAccountAction: vi.fn(),
  syncPlayerAccountAction: sync,
}));
vi.mock("@/server/actions/match-history", () => ({ refreshMatchesAction: vi.fn(), catchUpFiguresAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/toast", () => ({ toast }));

/** A synthetic account whose last sync failed, so that its row offers Retry sync. */
const ACCOUNT: RiotAccountRecord = {
  id: "account-1",
  ownerType: "player",
  playerId: "player-1",
  gameName: "Sample",
  tagLine: "TEST",
  riotId: "Sample#TEST",
  platform: "oc1",
  platformSource: "riot",
  puuid: "kept-on-server",
  puuidResolvedAt: null,
  riotIdCheckedAt: null,
  resolveAttempts: 0,
  label: "main",
  sortOrder: null,
  role: null,
  tier: null,
  division: null,
  leaguePoints: null,
  rankedWins: null,
  rankedLosses: null,
  rankUpdatedAt: null,
  rankQueue: null,
  lastSyncAt: new Date(Date.now() - 86_400_000),
  syncStatus: "failed",
  syncError: "Riot did not answer.",
  historyBackfill: null,
  createdAt: new Date(Date.now() - 7 * 86_400_000),
};

let root: Root | null = null;
let host: HTMLElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.replaceChildren(host);
  sync.mockReset();
  for (const show of Object.values(toast)) show.mockReset();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

async function renderPanel(): Promise<HTMLButtonElement> {
  const { RiotAccountsPanel } = await import("@/components/team/riot-accounts-panel");
  root = createRoot(host);
  await act(async () => root!.render(createElement(RiotAccountsPanel, { playerId: "player-1", accounts: [ACCOUNT], riotConfigured: true, editable: true })));
  const button = [...host.querySelectorAll("button")].find((element) => element.textContent?.includes("Retry sync"));
  expect(button, "the row's Retry sync").toBeDefined();
  return button as HTMLButtonElement;
}

/** Runs `step` with the process's unhandled rejections taken here, not by the test runner, and returns them. */
async function rejectionsDuring(step: () => Promise<void>): Promise<unknown[]> {
  const caught: unknown[] = [];
  const runners = process.listeners("unhandledRejection");
  const take = (reason: unknown) => void caught.push(reason);
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", take);
  try {
    await step();
    // Node says a rejection is unhandled after the microtasks that could have handled it.
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    process.off("unhandledRejection", take);
    for (const runner of runners) process.on("unhandledRejection", runner);
  }
  return caught;
}

describe("Retry sync, when the action call rejects (RV-X-B4)", () => {
  it("frees the panel's buttons again, and the rejection still reaches the page's handler of unhandled rejections", async () => {
    const button = await renderPanel();
    const failure = new DesktopActionError("offline", "syncPlayerAccountAction", "The app cannot reach the server.");
    sync.mockRejectedValueOnce(failure);

    const caught = await rejectionsDuring(async () => {
      await act(async () => button.click());
    });

    expect(sync).toHaveBeenCalledTimes(1);
    expect(caught).toEqual([failure]);
    expect(button.disabled, "Retry sync after the rejection").toBe(false);
    // The panel's other buttons share the busy state: the account's options again.
    const options = host.querySelector<HTMLButtonElement>('button[aria-label="Options for Sample#TEST"]');
    expect(options?.disabled, "the account's options after the rejection").toBe(false);
  });

  it("is busy while the action call runs, and free once it answers", async () => {
    const button = await renderPanel();
    let answer: (value: unknown) => void = () => {};
    sync.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await act(async () => button.click());
    expect(button.disabled, "while it runs").toBe(true);
    await act(async () => answer({ ok: true, data: { status: "ok", newGames: 0 } }));
    expect(button.disabled, "once it answered").toBe(false);
    expect(toast.success).toHaveBeenCalledWith("Sample#TEST: no new games");
  });
});

describe("the certification account (RV-X-B4: the finding's scenario)", () => {
  it("is offered neither Retry sync nor the profile's Refresh: no player of its own, and no right to manage Riot accounts, on the server and in the desktop's reading", () => {
    const server = sessionFromUser({ id: "00000000-0000-4000-8000-000000000001", role: "player", displayName: "Certification", playerId: null, username: "sample-account", hasPassword: true, mustChangePassword: false, setupCompletedAt: new Date(), certification: true });
    const desktop = readSession(JSON.parse(JSON.stringify(server)));
    expect(desktop, "the desktop's reading of the snapshot").not.toBeNull();
    for (const session of [server, desktop!]) {
      expect(session.playerId).toBeNull();
      // refreshFor and the panel's `editable`: neither the player's own account nor one that manages Riot accounts.
      expect(canManageRiotAccounts(session, "player-1")).toBe(false);
    }
  });
});
