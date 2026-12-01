"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { ChampionRow } from "@/server/players/overview";
import type { ChampionPreviewData, PairingGamesData, PreviewScope } from "@/server/players/champion-preview";
import type { PreviewResult } from "@/server/actions/champion-preview";
import { getChampionPreviewAction, getPairingGamesAction } from "@/server/actions/champion-preview";
import type { Role } from "@/domain/roles";
import { isGameRole } from "@/domain/season-stats";
import { UPDATED_WHILE_OPEN, earlierVersionHandled } from "@/components/new-version";

/*
  All Champions' preview: its place in the address and in history, and its data (docs/MATCHUPS.md).

  The address holds it (?champion=&crole=[&vs=]): the first open pushes one history entry;
  switching champion, position or opponent replaces it; closing goes Back when this page pushed it,
  so Back always closes and never walks through champions or positions. Nothing re-renders the page:
  the address changes through the History API, and the content comes from two light server actions,
  kept per page.

  Closing leaves the list where the reader is (the owner's request of 25 Nov 2026: "Preserve
  champion list position… when closing the preview"): going Back over the preview's entry, the
  browser would scroll the page to where it was when the preview opened, a jump for anyone who read
  on down the list meanwhile. So the list's own entry restores no scroll while the preview's entry is
  on top of it (its scroll restoration "manual", set just before the push; the preview's entry keeps
  the browser's own, so a page a link in the preview opened comes Back to it as usual), and gets the
  browser's restoration again once the preview has closed (keepListPlace).
*/

/**
 * The list's history entry restores no scroll while the preview's entry is on top of it: `push` is
 * the push of the preview's entry, run between the list's entry's restoration set to "manual" and
 * the preview's entry's set back to what it was; the returned function gives the list's entry its
 * restoration back once the preview has closed (Close, Escape or Back over it). Exported for its test.
 */
export function keepListPlace(history: Pick<History, "scrollRestoration">, push: () => void): () => void {
  const was = history.scrollRestoration;
  history.scrollRestoration = "manual";
  push();
  history.scrollRestoration = was;
  return () => {
    history.scrollRestoration = was;
  };
}

export interface PreviewSelection {
  championId: string;
  role: Role | null;
  vs: string | null;
}

/** The preview's address parameters (old links' `tab` included, so closing drops it). */
export const PREVIEW_KEYS: readonly string[] = ["champion", "crole", "vs", "tab"];

/**
 * The list's own query in an address (its filters and sort, without the preview's keys), in one
 * order: what the preview's entry was pushed over, compared when it closes.
 */
export function listQuery(search: string): string {
  const q = new URLSearchParams(search);
  for (const k of PREVIEW_KEYS) q.delete(k);
  return [...q.entries()].sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y)).map(([k, v]) => `${k}=${v}`).join("&");
}

/**
 * Whether closing goes Back over the preview's entry: only where this page pushed it and the list's
 * query is still the one it was pushed over. A filter changed meanwhile keeps the champion open (the
 * owner's request of 27 Nov 2026) and replaces the entry with the new filters: Back from there would
 * bring the old filters back, so closing replaces instead.
 */
export function closeGoesBack(pushedOver: string | null, search: string): boolean {
  return pushedOver !== null && listQuery(search) === pushedOver;
}

export function previewFrom(sp: URLSearchParams): PreviewSelection | null {
  const championId = sp.get("champion");
  if (!championId) return null;
  const role = sp.get("crole");
  return { championId, role: isGameRole(role) ? role : null, vs: sp.get("vs") };
}

/**
 * The champion's row a selection names, and the position it shows: the one in the address where
 * the champion was played in it within the filters, else its most played one (null for a champion
 * no game of which records a position). Null when the champion is not on the list.
 */
export function selectionFor(rows: readonly ChampionRow[], sel: PreviewSelection): { row: ChampionRow; role: Role | null } | null {
  const row = rows.find((c) => c.championId === sel.championId);
  if (!row) return null;
  return { row, role: (sel.role && row.roles.some((r) => r.role === sel.role) ? sel.role : null) ?? row.role };
}

/** The query of an address this page writes, as useSearchParams' toString gives it. */
function queryOf(url: string): string {
  return new URLSearchParams(new URL(url, window.location.href).search).toString();
}

/** The preview's place in the address and in history. */
export function usePreviewAddress() {
  const pathname = usePathname();
  const sp = useSearchParams();
  const urlKey = sp.toString();
  /*
    The pick shown at once (the owner's report of 1 Dec 2026: "sometimes when trying to change champions or opponents in
    All Champions it gets stuck with no indication that it's actually loading"). Next turns each history call into a
    restore of its router, an update on the router's one state hook; while a page refresh is on its way (FreshnessWatcher,
    the Refresh button) React holds that update with the refresh's, so useSearchParams kept the old champion, its row and
    its pane until the whole profile had come back (5 s with the refresh held 5 s). The query each pick writes is held
    here ahead of the router (React.useOptimistic, set in the same transition as the history call), so the row, the pane,
    what is read out and the request switch in the urgent render; once the router has the address it is the router's
    again. This relies on Next updating its state inside the patched history call (true in 16.4.6): if that changes, a
    pick shows when the router has it, as before.
  */
  const [query, setAhead] = React.useOptimistic(urlKey);
  const sel = React.useMemo(() => previewFrom(new URLSearchParams(query)), [query]);
  // Opened from this page: closing goes back in history (so Back never reopens it), while the list's
  // query is the one the preview's entry was pushed over (closeGoesBack).
  const pushed = React.useRef(false);
  const pushedOver = React.useRef<string | null>(null);
  // Gives the list's entry its scroll restoration back once the preview it pushed has closed (keepListPlace).
  const listPlace = React.useRef<(() => void) | null>(null);
  const urlWith = React.useCallback(
    (changes: Record<string, string | null>) => {
      const q = new URLSearchParams(window.location.search);
      for (const [k, v] of Object.entries(changes)) {
        if (v === null) q.delete(k);
        else q.set(k, v);
      }
      return `${pathname}${q.size ? `?${q.toString()}` : ""}`;
    },
    [pathname],
  );
  /** Writes the address (`write`, a history call), its query shown at once. */
  const ahead = (url: string, write: () => void) =>
    React.startTransition(() => {
      setAhead(queryOf(url));
      write();
    });
  const replace = (url: string) => ahead(url, () => window.history.replaceState(null, "", url));
  const show = (championId: string, role: Role | null) => {
    const url = urlWith({ champion: championId, crole: role, vs: null, tab: null });
    // From the address as it is now, not the last render's: two quick clicks push once.
    if (new URLSearchParams(window.location.search).has("champion")) replace(url);
    else {
      pushed.current = true;
      pushedOver.current = listQuery(window.location.search);
      ahead(url, () => {
        listPlace.current = keepListPlace(window.history, () => window.history.pushState(null, "", url));
      });
    }
  };
  const setVs = (vs: string | null) => replace(urlWith({ vs, tab: null }));
  // Another position of the same champion: its own opponents, so the opponent goes with the old one.
  const setRole = (role: Role) => replace(urlWith({ crole: role, vs: null, tab: null }));
  const close = () => {
    const back = pushed.current && closeGoesBack(pushedOver.current, window.location.search);
    pushed.current = false;
    pushedOver.current = null;
    if (back) window.history.back();
    else replace(urlWith(Object.fromEntries(PREVIEW_KEYS.map((k) => [k, null]))));
  };
  // The champion has no game in the list's new filters: the preview's keys go, by a replace (no entry to go Back to).
  const drop = () => {
    pushed.current = false;
    pushedOver.current = null;
    replace(urlWith(Object.fromEntries(PREVIEW_KEYS.map((k) => [k, null]))));
  };
  // Back closed it: a later open pushes again, and the list's entry restores its scroll again (the
  // page now where the reader left it).
  React.useEffect(() => {
    if (sel) return;
    pushed.current = false;
    pushedOver.current = null;
    if (listPlace.current) listPlace.current();
    // Back over a preview this page opened before a link in it led away (this list drawn anew since):
    // the browser's own restoration, which nothing else in the app changes.
    else if (window.history.scrollRestoration === "manual") window.history.scrollRestoration = "auto";
    listPlace.current = null;
  }, [sel]);
  return { sel, show, setVs, setRole, close, drop };
}

/** What the preview's data can be: the server's answer, or a load that failed in this browser (taken too long, cut off, or from an earlier build). */
export type LoadResult<T> = PreviewResult<T> | { status: "failed"; message: string; /** The page is from an earlier build: Reload, not Try again. */ reload?: boolean };
type Answered<T> = Extract<PreviewResult<T>, { status: "ok" }>;

/**
 * How long an answer may take before the preview says so and offers to try again. A cold answer takes 1–3 s on production
 * (the function's start, then 4–6 database round trips in a row); a request that never comes back held the preview's
 * skeleton for good until 1 Dec 2026.
 */
export const ANSWER_TIMEOUT_MS = 15_000;
/** The words of a load that failed (the request cut off or answered with an error page) or took too long. */
export const LOAD_FAILED = "The games could not be loaded.";
export const LOAD_TOO_LONG = "The games are taking too long to load.";

type Loader<T> = (key: string, run: () => Promise<PreviewResult<T>>) => Promise<LoadResult<T>>;

/** The answers kept for one generation of the list's data, seeded with the server's. */
export interface AnswerCache<T> {
  generation: unknown;
  store: Map<string, Promise<LoadResult<T>>>;
  /** The answers already in hand, read in the render that asks for them (settledAnswer): a revisit draws no frame of loading. */
  settled: Map<string, Answered<T>>;
}

/**
 * The cache for `generation` (listSignature: what the list's data says of the preview's answers): the one in hand while it
 * is the same, so switching back to a champion asks nothing again, also across a refresh that changed none of it; a new one,
 * seeded with the new render's answers, once a server render brings new games (a refresh: the page's FreshnessWatcher). Kept
 * across such a refresh, an answer would disagree with the refreshed figures above it (the opponents and "Known in X of Y
 * games" against "N games · W L").
 */
export function cacheFor<T>(current: AnswerCache<T> | null, generation: unknown, seed: Array<[string, T]>): AnswerCache<T> {
  if (current && current.generation === generation) return current;
  const answers = seed.map(([k, data]): [string, Answered<T>] => [k, { status: "ok", data }]);
  return { generation, store: new Map(answers.map(([k, r]) => [k, Promise.resolve(r)])), settled: new Map(answers) };
}

/** The answer for `key` when the cache already has it (the server's seed, or an answer that has come back), else undefined. */
export function settledAnswer<T>(cache: AnswerCache<T>, key: string): Answered<T> | undefined {
  return cache.settled.get(key);
}

/**
 * The answer for `key`: the one kept, or `run`'s, kept only when it is an answer (a refusal or a failed load is asked again
 * next time). `run` races a timer: an answer not back in `timeoutMs` is a failure the reader can try again, and so is a
 * request that fails (cut off, an error page). An action of an earlier build reloads the page (new-version.tsx); where that
 * was refused, the failure says the app was updated and offers Reload.
 */
export function answerFrom<T>(cache: AnswerCache<T>, key: string, run: () => Promise<PreviewResult<T>>, timeoutMs = ANSWER_TIMEOUT_MS): Promise<LoadResult<T>> {
  const { store, settled } = cache;
  const hit = store.get(key);
  if (hit) return hit;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<LoadResult<T>>((resolve) => {
    timer = setTimeout(() => resolve({ status: "failed", message: LOAD_TOO_LONG }), timeoutMs);
  });
  const asked = run().catch((error: unknown): LoadResult<T> => (earlierVersionHandled(error) ? { status: "failed", message: UPDATED_WHILE_OPEN, reload: true } : { status: "failed", message: LOAD_FAILED }));
  const p = Promise.race([asked, late]).finally(() => clearTimeout(timer));
  store.set(key, p);
  void p.then((r) => {
    if (store.get(key) !== p) return;
    if (r.status === "ok") settled.set(key, r);
    else store.delete(key);
  });
  return p;
}

/** One answer per key while the list's data stays the same (cacheFor), and the answers already in hand. */
function useCache<T>(seed: Array<[string, T]>, generation: unknown): { load: Loader<T>; now: (key: string) => Answered<T> | undefined } {
  const [held, setHeld] = React.useState(() => cacheFor<T>(null, generation, seed));
  const cache = cacheFor(held, generation, seed);
  if (cache !== held) setHeld(cache);
  return React.useMemo(() => ({ load: (key, run) => answerFrom(cache, key, run), now: (key) => settledAnswer(cache, key) }), [cache]);
}

export type ListScope = Omit<PreviewScope, "champion" | "role">;
const keyOf = (scope: ListScope, champion: string, role: Role, vs?: string) => JSON.stringify([scope.season, scope.mode, scope.account, champion, role, vs ?? null]);

/**
 * The generation of the preview's answers: the list's scope and, for each champion, what its answers are counted from (its
 * games, wins, games with a full record, and games in each position). A refresh that changes none of it (most do: the
 * FreshnessWatcher refreshes for any change in the player's data) keeps the answers in hand; one with a new game asks
 * again. A change it cannot see (a timeline arriving, which moves the gold at 10:00) waits for the next new game or a reload.
 */
export function listSignature(scope: ListScope, rows: ReadonlyArray<Pick<ChampionRow, "championId" | "selected" | "performance" | "roles" | "noRole">>): string {
  return JSON.stringify([scope.season, scope.mode, scope.account, rows.map((r) => [r.championId, r.selected.games, r.selected.wins, r.performance.detailedGames, r.noRole, r.roles.map((x) => [x.role, x.games, x.wins])])]);
}

/**
 * The preview's data: loaded through the actions, kept while the list's data stays the same, seeded
 * by the server's render. `generation` is listSignature of that data (a refresh with new games brings a new one).
 */
export function usePreviewData(playerId: string, scope: ListScope, initial: { preview: ChampionPreviewData | null; pairing: PairingGamesData | null }, generation: unknown) {
  const previews = useCache<ChampionPreviewData>(initial.preview ? [[keyOf(scope, initial.preview.champion, initial.preview.role), initial.preview]] : [], generation);
  const pairings = useCache<PairingGamesData>(initial.pairing ? [[keyOf(scope, initial.pairing.champion, initial.pairing.role, initial.pairing.vs), initial.pairing]] : [], generation);
  const preview = React.useCallback((champion: string, role: Role) => previews.load(keyOf(scope, champion, role), () => getChampionPreviewAction(playerId, { ...scope, champion, role })), [previews, playerId, scope]);
  const pairing = React.useCallback((champion: string, role: Role, vs: string) => pairings.load(keyOf(scope, champion, role, vs), () => getPairingGamesAction(playerId, { ...scope, champion, role }, vs)), [pairings, playerId, scope]);
  const previewNow = React.useCallback((champion: string, role: Role) => previews.now(keyOf(scope, champion, role)), [previews, scope]);
  const pairingNow = React.useCallback((champion: string, role: Role, vs: string) => pairings.now(keyOf(scope, champion, role, vs)), [pairings, scope]);
  return React.useMemo(() => ({ preview, pairing, previewNow, pairingNow, initial, generation, scopeKey: JSON.stringify([scope.season, scope.mode, scope.account]) }), [preview, pairing, previewNow, pairingNow, initial, generation, scope]);
}

/**
 * An answer for exactly this key, or null while it loads, and `retry` after a failure. An answer the cache already has
 * (`now`) is the render's own, never a frame of loading first. A new generation of the list's data asks again (the
 * refreshed render's answer, or the action), showing the answer it has until then.
 */
export function useAnswer<T>(key: string | null, generation: unknown, load: (() => Promise<LoadResult<T>>) | null, seed: T | null, now: (() => Answered<T> | undefined) | null = null): { result: LoadResult<T> | null; retry: () => void } {
  const [got, setGot] = React.useState<{ key: string; result: LoadResult<T> } | null>(() => (key && seed ? { key, result: { status: "ok", data: seed } } : null));
  // Try again: the same key asked anew (a failure is never kept, so the request goes out again).
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    if (!key || !load) return;
    let live = true;
    void load().then((result) => {
      if (live) setGot({ key, result });
    });
    return () => {
      live = false;
    };
    // The key, the generation and the attempt name the request; `load` is rebuilt with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, generation, attempt]);
  const retry = React.useCallback(() => {
    // Server Actions run one at a time in Next's router, so a request that never came back holds every later one. A restore
    // of the address as it is (Next's own, for a history call) takes the head of that queue: the new request goes at once,
    // and the restore asks the server for nothing.
    window.history.replaceState(null, "", window.location.href);
    setGot((g) => (g && g.key === key ? null : g));
    setAttempt((n) => n + 1);
  }, [key]);
  const held = key && now ? now() : undefined;
  return { result: held ?? (got && got.key === key ? got.result : null), retry };
}

/** The preview's data, as usePreviewData gives it. */
export type PreviewData = ReturnType<typeof usePreviewData>;
