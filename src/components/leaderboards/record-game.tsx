"use client";

import * as React from "react";
import Link from "next/link";
import { History } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { isPlainClick } from "@/lib/back-to-top";
import { Peek, usePeek } from "@/components/ui/peek";
import { closeInPlace } from "@/components/ui/address-item";
import { ROW_LINK_COVER, RowLink } from "@/components/ui/data-list";
import { useWindowPosture, useWorkspace } from "@/components/ui/posture";
import type { PortraitChampion } from "@/components/champion-portrait";
import { MatchDetailCacheContext, createMatchDetailCache } from "@/components/match-history/match-detail-cache";
import { MatchDetailModal } from "@/components/match-history/match-detail";
import { PostGame } from "@/components/match-history/post-game";
import { fmtDuration } from "@/components/match-history/match-format";
import { ROLE_LABELS, type Role } from "@/domain/roles";
import type { MatchDetailResult } from "@/server/players/match-history";
import { formatDate } from "@/lib/format";
import { recordGameNav } from "./record-steps";

/*
  A record's game over the board (PLAN S6c, UD.L3): a record row opens the game that set it at
  `/leaderboards?match=…` (the season kept), a docked Peek on wider screens and the window on phones
  (S4a's Peek), with "Open in Match History" inside. Closing (✕, Escape, Back) leaves you on the
  board: the first open pushes one entry, ‹ › replace it (address-item.ts).

  In the one-screen workspace (docs/RESPONSIVE.md, "Leaderboards") the game opens in Match History's game window instead
  (MatchDetailModal's `workspace`: the match window's width at the workspace's height, the view never scrolling, its pages
  where it does not fit): a docked panel never scrolls inside there, and a game is taller than one. The
  same address and history: opening pushes the one entry, Previous and Next replace it, stepping from record to record where
  there is another record's game (record-steps.ts; none at all for one), and Close, Escape or Back close it on the board,
  the focus back on the record of the game last seen. Opened from the keyboard or by a link, Close has the focus (DetailModal's
  `headlessClose`). The record it set and Open in Match History are on its header line. Phones, tablets and every window
  outside the workspace keep the Peek, as before.

  The game is read through Match History's own actions (getMatchDetailAction and the rest), which
  establish who is asking first and reapply the profile's checks: teammates' games only with
  view-teammate-stats, and a personal-use profile's never for another member. The board lists team
  members only, and an address naming any other game opens nothing.
*/

export interface RecordGame {
  matchId: string;
  playerId: string;
  /** "Most kills in a game · Gwen": the Peek's title. */
  title: string;
  /** The game in the holder's Match History. */
  historyHref: string;
}

/**
 * Leaderboards' two Peeks (a player, `?player=`, and a record's game, `?match=`) share the board's
 * right edge, so one at a time: opening one first takes the other out of the address (replacing its
 * entry, not adding one) and tells it so, as Back would (its address item follows popstate); the one
 * opening takes over that entry where it was pushed (closeInPlace). So Back then closes the one in
 * view and leaves the board.
 */
export function dropOtherPeek(param: "player" | "match") {
  // Where its entry was pushed, the Peek opened next takes that entry over (address-item.ts).
  closeInPlace(param);
}

const RecordGameContext = React.createContext<{
  row: (matchId: string) => {
    href: string;
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => void;
    selected: boolean;
  };
} | null>(null);

export function RecordGamePeek({ games, championsById, children }: { games: RecordGame[]; championsById: Record<string, PortraitChampion>; children: React.ReactNode }) {
  const ids = React.useMemo(() => [...new Set(games.map((g) => g.matchId))], [games]);
  const peek = usePeek({ param: "match", ids });
  const cache = React.useMemo(() => createMatchDetailCache(), []);
  const pathname = usePathname();
  const search = useSearchParams();
  // The record pressed, for the focus once the game window closes (its game, or another record's after Previous and Next).
  const pressed = React.useRef<HTMLElement | null>(null);
  const row = React.useCallback(
    (matchId: string) => {
      const q = new URLSearchParams(search?.toString() ?? "");
      q.set("match", matchId);
      return {
        href: `${pathname}?${q.toString()}`,
        onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
          // A click that asks for another tab or window is the browser's.
          if (!isPlainClick(e)) return;
          e.preventDefault();
          dropOtherPeek("player");
          pressed.current = e.currentTarget;
          peek.toggle(matchId, e.currentTarget);
        },
        selected: peek.id === matchId,
      };
    },
    [pathname, search, peek],
  );
  // The one-screen workspace's game window (Match History's), never the docked panel there; unknown while hydrating, when
  // nothing is drawn for a game a link names (the panel would show for a frame, then give way to the window).
  const ws = useWorkspace();
  const windowPosture = useWindowPosture();
  const inWindow = ws === true && !windowPosture;
  // The game last shown: the window's cleanup runs as it leaves the page, after the address has dropped it.
  const shown = React.useRef<string | null>(null);
  const openId = peek.id;
  React.useLayoutEffect(() => {
    if (openId) shown.current = openId;
  }, [openId]);
  const refocus = React.useCallback(() => {
    const id = shown.current;
    if (!id) return;
    const at = pressed.current?.isConnected && pressed.current.getAttribute("data-peek-row") === id ? pressed.current : document.querySelector<HTMLElement>(`[data-peek-row="${CSS.escape(id)}"]`);
    at?.focus({ preventScroll: true });
  }, []);
  const value = React.useMemo(() => ({ row }), [row]);
  // An address naming both (a copied link): the game, the later and narrower one, stays.
  React.useEffect(() => {
    if (new URLSearchParams(window.location.search).has("match")) dropOtherPeek("player");
  }, []);
  const game = peek.id ? (games.find((g) => g.matchId === peek.id) ?? null) : null;
  const open = peek.open;
  const go = React.useCallback((matchId: string) => open(matchId), [open]);
  return (
    <RecordGameContext.Provider value={value}>
      {children}
      <MatchDetailCacheContext.Provider value={cache}>
        {ws === null ? null : inWindow ? (
          game ? (
            <MatchDetailModal
              playerId={game.playerId}
              matchId={game.matchId}
              championsById={championsById}
              onClose={peek.close}
              nav={recordGameNav(ids, game.matchId, go)}
              steps={ids.length > 1}
              positionNoun="Record game"
              headerAside={<RecordGameAside game={game} />}
              refocus={refocus}
              workspace
            />
          ) : null
        ) : (
          <Peek peek={peek} label="Record game" title={game?.title ?? "Game"} itemKey={game ? game.matchId : null} windowSize="wide" testId="record-game-peek">
            {game ? <RecordGameBody key={game.matchId} game={game} championsById={championsById} /> : null}
          </Peek>
        )}
      </MatchDetailCacheContext.Provider>
    </RecordGameContext.Provider>
  );
}

/** The game window's header line, before its steps: the record the game set and Open in Match History. */
function RecordGameAside({ game }: { game: RecordGame }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-testid="record-game-aside">
      <p className="min-w-0 text-xs text-fg-muted [overflow-wrap:anywhere]" data-testid="record-game-title">
        {game.title}
      </p>
      <HistoryLink href={game.historyHref} />
    </div>
  );
}

/** The game in its holder's Match History. */
function HistoryLink({ href }: { href: string }) {
  return (
    <Link
      href={href}
      prefetch={false}
      className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-fg transition-colors hover:border-border-strong hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:min-h-11"
      data-testid="record-game-history"
    >
      <History className="h-3.5 w-3.5" aria-hidden />
      Open in Match History
    </Link>
  );
}

function RecordGameBody({ game, championsById }: { game: RecordGame; championsById: Record<string, PortraitChampion> }) {
  const cache = React.useContext(MatchDetailCacheContext)!;
  const [result, setResult] = React.useState<MatchDetailResult | null>(null);
  React.useEffect(() => {
    let live = true;
    cache.load(game.playerId, game.matchId).then(
      (r) => live && React.startTransition(() => setResult(r)),
      () =>
        live &&
        setResult({
          status: "unavailable",
          message: "The game could not be loaded just now. Close it and open it again in a moment.",
        }),
    );
    return () => {
      live = false;
    };
  }, [cache, game.playerId, game.matchId]);
  const champ = React.useCallback((id: string | null): PortraitChampion => (id ? (championsById[id] ?? { id, name: id, portraitUrl: "" }) : { id: "unknown", name: "Unknown", portraitUrl: "" }), [championsById]);
  const view = result?.status === "ok" ? result.view : null;
  return (
    <div className="space-y-3" data-testid="record-game-body">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {view ? (
          <p className="text-xs tabular-nums text-fg-muted" data-testid="record-game-meta">
            <span className={view.win ? "font-semibold text-blue" : "font-semibold text-red"}>{view.win ? "Victory" : "Defeat"}</span>
            {" · "}
            {[view.queue, fmtDuration(view.durationS), view.role && view.role !== "UNKNOWN" ? (ROLE_LABELS[view.role as Role] ?? view.role) : null, formatDate(new Date(view.playedAt))].filter(Boolean).join(" · ")}
          </p>
        ) : (
          <span />
        )}
        <HistoryLink href={game.historyHref} />
      </div>
      {!result ? (
        <div className="space-y-2" role="status" data-testid="record-game-loading">
          <span className="sr-only">Loading the game</span>
          <div className="h-48 animate-pulse rounded-panel bg-surface-2 motion-reduce:animate-none" aria-hidden />
        </div>
      ) : view ? (
        <PostGame playerId={game.playerId} view={view} champ={champ} variant="window" />
      ) : (
        <p className="rounded-panel border border-dashed border-border p-4 text-sm text-fg-muted" data-testid="record-game-message">
          {result.status === "ok" ? null : result.message}
        </p>
      )}
    </div>
  );
}

/** A record row's press: the game over the board (a link to the board's address with `?match=`), laid over the row as RowLink is; the plain link without the Peek. */
export function RecordGameLink({ matchId, href, children }: { matchId: string; href: string; children: React.ReactNode }) {
  const ctx = React.useContext(RecordGameContext);
  if (!ctx)
    return (
      <RowLink href={href} prefetch={false} testId="record-open">
        {children}
      </RowLink>
    );
  const r = ctx.row(matchId);
  return (
    <a
      href={r.href}
      onClick={r.onClick}
      aria-current={r.selected ? "true" : undefined}
      className={`${ROW_LINK_COVER} rounded-[inherit]`}
      data-row-link=""
      data-peek-row={matchId}
      data-selected={r.selected || undefined}
      data-testid="record-open"
    >
      <span className="sr-only">{children}</span>
    </a>
  );
}
