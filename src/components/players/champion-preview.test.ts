import { afterEach, describe, expect, it, vi } from "vitest";
import type { PreviewResult } from "@/server/actions/champion-preview";
import type { ChampionRow } from "@/server/players/overview";
import { answerFrom, cacheFor, listSignature, settledAnswer, type ListScope } from "./champion-preview";
import { ANSWER_TIMEOUT_MS, LOAD_FAILED, LOAD_TOO_LONG } from "./preview-data";
import { UPDATED_WHILE_OPEN } from "@/components/new-version";

const ok = (data: string): PreviewResult<string> => ({ status: "ok", data });

describe("the preview's answers (cacheFor, answerFrom)", () => {
  it("keeps an answer while the list's data is the same: switching back asks nothing again", async () => {
    const data = {};
    const cache = cacheFor<string>(null, data, [["gwen", "seeded"]]);
    const run = vi.fn(async () => ok("asked"));
    expect(await answerFrom(cache, "gwen", run)).toEqual(ok("seeded"));
    expect(await answerFrom(cache, "nasus", run)).toEqual(ok("asked"));
    expect(await answerFrom(cache, "nasus", run)).toEqual(ok("asked"));
    expect(run).toHaveBeenCalledTimes(1);
    // A render with the same data (the address changing, a re-render) keeps the same answers.
    expect(cacheFor(cache, data, [["gwen", "other"]])).toBe(cache);
  });

  it("starts afresh when a server render brings new data (a refresh after new games), with that render's answers", async () => {
    const before = cacheFor<string>(null, { games: 14 }, [["gwen", "14 games"]]);
    await answerFrom(before, "nasus", async () => ok("old tally"));
    const after = cacheFor(before, { games: 15 }, [["gwen", "15 games"]]);
    expect(after).not.toBe(before);
    // The refreshed render's answer replaces the one kept, so the tally agrees with the figures above it.
    expect(await answerFrom(after, "gwen", async () => ok("asked"))).toEqual(ok("15 games"));
    // The others are asked again when shown.
    const run = vi.fn(async () => ok("new tally"));
    expect(await answerFrom(after, "nasus", run)).toEqual(ok("new tally"));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("keeps only answers: a refusal or a failed load is asked again next time", async () => {
    const cache = cacheFor<string>(null, {}, []);
    expect(await answerFrom(cache, "gwen", async () => ({ status: "not-found", message: "No." }) as PreviewResult<string>)).toMatchObject({ status: "not-found" });
    // A request that fails (cut off, an error page) is the browser's failure, offered again (Try again), never the server's refusal.
    expect(await answerFrom(cache, "gwen", () => Promise.reject(new Error("offline")))).toEqual({ status: "failed", message: LOAD_FAILED });
    expect(await answerFrom(cache, "gwen", async () => ok("asked"))).toEqual(ok("asked"));
  });

  it("a page from an earlier build says the app was updated and offers Reload (its own reload refused here: no storage), not Try again", async () => {
    const cache = cacheFor<string>(null, {}, []);
    const stale = Object.assign(new Error("Server Action was not found on the server."), { name: "UnrecognizedActionError" });
    expect(await answerFrom(cache, "gwen", () => Promise.reject(stale))).toEqual({ status: "failed", message: UPDATED_WHILE_OPEN, reload: true });
    expect(await answerFrom(cache, "gwen", () => Promise.reject(new Error("offline")))).toEqual({ status: "failed", message: LOAD_FAILED });
  });
});

describe("a request that never comes back (the owner's report of 1 Dec 2026: a pick stuck with no sign)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fails after ANSWER_TIMEOUT_MS, and the next ask goes to the server again (the entry is dropped, never kept)", async () => {
    vi.useFakeTimers();
    const cache = cacheFor<string>(null, {}, []);
    const hung = vi.fn(() => new Promise<PreviewResult<string>>(() => {}));
    let result: unknown = null;
    void answerFrom(cache, "gwen", hung).then((r) => (result = r));
    await vi.advanceTimersByTimeAsync(ANSWER_TIMEOUT_MS - 1);
    expect(result).toBeNull();
    // Asked again while it waits: the same request, not a second one.
    void answerFrom(cache, "gwen", hung);
    expect(hung).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toEqual({ status: "failed", message: LOAD_TOO_LONG });
    expect(cache.store.has("gwen")).toBe(false);
    expect(settledAnswer(cache, "gwen")).toBeUndefined();
    const run = vi.fn(async () => ok("asked"));
    const again = answerFrom(cache, "gwen", run);
    await vi.advanceTimersByTimeAsync(0);
    expect(await again).toEqual(ok("asked"));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("an answer in time clears its timer: nothing fires later", async () => {
    vi.useFakeTimers();
    const cache = cacheFor<string>(null, {}, []);
    const p = answerFrom(cache, "gwen", async () => ok("asked"));
    await vi.advanceTimersByTimeAsync(0);
    expect(await p).toEqual(ok("asked"));
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("answers in hand are read in the render that asks for them (settledAnswer)", () => {
  it("the server's seed and every answer that has come back, never a refusal or a failure", async () => {
    const cache = cacheFor<string>(null, "gen", [["gwen", "seeded"]]);
    expect(settledAnswer(cache, "gwen")).toEqual(ok("seeded"));
    const asked = answerFrom(cache, "nasus", async () => ok("asked"));
    // Not before it has come back: until then the preview shows its loading line.
    expect(settledAnswer(cache, "nasus")).toBeUndefined();
    await asked;
    expect(settledAnswer(cache, "nasus")).toEqual(ok("asked"));
    // The same object each time, so a render that reads it again changes nothing below it.
    expect(settledAnswer(cache, "nasus")).toBe(settledAnswer(cache, "nasus"));
    await answerFrom(cache, "darius", async () => ({ status: "not-found", message: "No." }) as PreviewResult<string>);
    await answerFrom(cache, "garen", () => Promise.reject(new Error("offline")));
    expect(settledAnswer(cache, "darius")).toBeUndefined();
    expect(settledAnswer(cache, "garen")).toBeUndefined();
    // A new generation holds only its own render's answers.
    const next = cacheFor(cache, "gen 2", [["gwen", "refreshed"]]);
    expect(settledAnswer(next, "gwen")).toEqual(ok("refreshed"));
    expect(settledAnswer(next, "nasus")).toBeUndefined();
  });
});

describe("the answers' generation is what the list's data says of them (listSignature)", () => {
  const scope: ListScope = { season: 2026, mode: "solo", account: "all" };
  const row = (championId: string, games: number, wins: number, detailedGames = games, roles: Array<[string, number, number]> = [["TOP", games, wins]], extra: Record<string, unknown> = {}) =>
    ({ championId, selected: { games, wins, losses: games - wins, winRate: games ? wins / games : null, lastPlayedAt: null }, performance: { detailedGames }, noRole: 0, roles: roles.map(([role, g, w]) => ({ role, games: g, wins: w })), ...extra }) as unknown as ChampionRow;
  const list = () => [row("Gwen", 12, 7), row("Nasus", 4, 1, 3, [["TOP", 3, 1], ["MID", 1, 0]])];

  it("the same for a refresh that changed none of the figures the answers are counted from (the cache is kept)", () => {
    expect(listSignature(scope, list())).toBe(listSignature({ ...scope }, list()));
    // Figures the answers are not counted from (the mastery, the tier) leave it as it is.
    const other = list().map((r) => ({ ...r, mastery: { points: 99 }, tier: "comfort" }) as unknown as ChampionRow);
    expect(listSignature(scope, other)).toBe(listSignature(scope, list()));
  });

  it("another for a new game, a changed result, a game's full record arriving, a game in another position, or another scope", () => {
    const base = listSignature(scope, list());
    const changed = [
      [row("Gwen", 13, 7), list()[1]!],
      [row("Gwen", 12, 8), list()[1]!],
      [row("Gwen", 12, 7, 11), list()[1]!],
      [list()[0]!, row("Nasus", 4, 1, 3, [["TOP", 2, 1], ["MID", 2, 0]])],
      [list()[0]!],
    ];
    for (const rows of changed) expect(listSignature(scope, rows)).not.toBe(base);
    expect(listSignature({ ...scope, season: 2025 }, list())).not.toBe(base);
    expect(listSignature({ ...scope, account: "0f6a7a32-0000-4000-8000-000000000000" }, list())).not.toBe(base);
  });
});

describe("closing the preview leaves the list where the reader is (keepListPlace)", () => {
  it("the list's entry restores no scroll while the preview's entry is on top of it; the preview's keeps the browser's own; closing gives the list's back", async () => {
    const { keepListPlace } = await import("./preview-data");
    // The History API's scroll restoration belongs to the current entry: the list's until the push, the preview's after it.
    const entries: Array<{ mode: ScrollRestoration }> = [{ mode: "auto" }];
    const history = {
      get scrollRestoration() {
        return entries.at(-1)!.mode;
      },
      set scrollRestoration(mode: ScrollRestoration) {
        entries.at(-1)!.mode = mode;
      },
    };
    const restore = keepListPlace(history, () => entries.push({ mode: history.scrollRestoration }));
    expect(entries.map((e) => e.mode), "the list's entry manual, the preview's the browser's own").toEqual(["manual", "auto"]);
    // Back over the preview's entry: the list's is current again, and gets the browser's restoration back once the preview has closed.
    entries.pop();
    restore();
    expect(entries.map((e) => e.mode)).toEqual(["auto"]);
  });
});

describe("the preview's close rule (listQuery, closeGoesBack)", () => {
  it("goes Back only while the list's query is the one the preview's entry was pushed over", async () => {
    const { closeGoesBack, listQuery } = await import("./preview-data");
    // The list's own query, without the preview's keys, in one order.
    expect(listQuery("?season=16&mode=all&champion=Ambessa&crole=TOP&vs=Darius")).toBe("mode=all&season=16");
    expect(listQuery("?mode=all&season=16")).toBe(listQuery("?season=16&mode=all&tab=matchups"));
    const pushedOver = listQuery("?season=16&mode=all");
    // Opened, then closed with the same filters: Back (the list's entry is under it).
    expect(closeGoesBack(pushedOver, "?season=16&mode=all&champion=Ambessa&crole=TOP")).toBe(true);
    expect(closeGoesBack(pushedOver, "?mode=all&champion=Ambessa&season=16&vs=Darius")).toBe(true);
    // A filter changed while it was open (the champion kept, O2): Back would bring the old filters back, so it replaces.
    expect(closeGoesBack(pushedOver, "?season=16&mode=solo&champion=Ambessa&crole=TOP")).toBe(false);
    expect(closeGoesBack(pushedOver, "?season=16&mode=all&role=TOP&champion=Ambessa")).toBe(false);
    // Not pushed by this page (a linked preview): never Back.
    expect(closeGoesBack(null, "?season=16&mode=all&champion=Ambessa")).toBe(false);
  });
});
