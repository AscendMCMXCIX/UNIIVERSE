/** Types of scripts/native-check-modes.mjs, for its unit test. */
export type Mode = "release" | "test";
/** A JSON value, as the configuration files hold. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export interface Check {
  name: string;
  mode: Mode | "both";
  hooks: boolean;
}
export interface Shell {
  mode: Mode;
  config: { [key: string]: Json };
  identifier: string;
  otherIdentifier: string;
  productName: string;
  app: string;
  dist: string;
}
export declare const MODES: readonly ["release", "test"];
export declare function buildMode(argv: readonly string[]): Mode;
export declare function mergePatch(target: unknown, patch: unknown): Json;
export declare function shellOf(mode: Mode, options: { root: string; windows: boolean; targetDir: string; conf?: unknown; testConf?: unknown }): Shell;
export declare function copyNames(root: string): { copy: string; seal: string };
export declare function ownCopy(mode: Mode, names: { copy: string; seal: string }, roots: readonly string[], createdBy: unknown): boolean;
export declare function diskStoreWithoutOpfs(start: { windows: boolean; launched: { stop: string | null; title?: string | null } | null; launchedWith: string }): { outcome: "fail" | "skip"; detail: string };
/** A start's outcome, as the release mode reads a document of the release build. */
export interface StartOutcome {
  path: string;
  heading: string | null;
  alert: string | null;
  stop: string | null;
  failed: boolean;
}
/** The origin-private file system's root, read outside the app: its names, or null and why not. */
export interface RootRead {
  names: string[] | null;
  why: string | null;
}
export declare const NO_OPFS: string;
export declare function showsSignIn(outcome: StartOutcome | null): boolean;
export declare function copyFound(root: RootRead): "none" | "kept" | "unsupported" | "unread";
export declare function signedOutStart(seen: { windows: boolean; outcome: StartOutcome | null; reach: string | null; appScripts: number; workers: number; root: RootRead }): boolean;
/** sign_in's answer for a sign-in the shell keeps. */
export declare const SIGNED_IN_REPLY: Readonly<{ status: 200; body: Readonly<{ ok: true }>; restarting: false }>;
/** A request the synthetic server saw, by what it carried: whether its body held what was typed, never the body. */
export interface SeenRequest {
  method: string;
  path: string;
  userAgent: string | null;
  authorization: string | null;
  fetchedAs: string[];
  typed: boolean;
}
/** Phase 8's N2 (formSignIn): what failed, each in words; none when it passes. */
export declare function formSignInProblems(seen: {
  version: string;
  refusedText: string;
  wrong: { requests: SeenRequest[]; alert: string | null; stayed: boolean; path: string | null; state: string | null };
  right: { requests: SeenRequest[]; landed: string | null; next: string; reply: unknown; quiet: boolean; state: string | null; member: boolean; tokenIn: string[] };
}): string[];
/** What the window and the shell showed after a session ended while the app showed it (N5, N6). */
export interface WatchedEnd {
  mounted: boolean;
  landed: string | null;
  newDocument: boolean;
  state: string | null;
  member: boolean;
}
/** How long after a session's end the open app may take to show the sign-in. */
export declare const ENDED_SHOWN_WITHIN: number;
/** Phase 8's N5 (sessionEnds): what failed, each in words; none when it passes. */
export declare function sessionEndsProblems(seen: { expired: WatchedEnd & { requests: number }; waited: WatchedEnd & { moved: boolean; within: number | null } }): string[];
/** How soon the long-poll must answer for a version older than the one in force. */
export declare const SINCE_ANSWERS_WITHIN: number;
/** 9ab's connectionState: what failed, each in words; none when it passes. */
export declare function connectionStateProblems(seen: { value: unknown; since: unknown; sinceTookMs: number; forged: unknown; now: number }): string[];
/** How far the connectionAdvance row steps the shell's clocks: the memory breaker's window. */
export declare const CLOCK_STEP_MS: number;
/** 9ab's connectionAdvance: what failed, each in words; none when it passes. */
export declare function connectionAdvanceProblems(seen: {
  before: unknown;
  after: unknown;
  step: { ok: true; step: number; total: number; ackMs: number } | { ok: false; why: string };
}): string[];
/** Phase 8's N6 (sessionRefreshed): what failed, each in words; none when it passes. */
export declare function sessionRefreshProblems(seen: {
  changed: { mounted: boolean; before: boolean; refreshes: number; newDocument: boolean; after: boolean };
  other: WatchedEnd & { refreshes: number };
}): string[];
/** Phase 8's N15, the shell's half (memoryStart): what was wrong, each in words; none when it passes. */
export declare function memoryStartProblems(seen: { windows: boolean; status: unknown; fileSystems: { found: number; unlisted: number } | null }): string[];
/** RV-G2-C2's probe (dragOut): an async function body run in the page. */
export declare const DRAG_OUT_PROBE: string;
/** RV-G2-C2 (dragOut): what the drags' probe found wrong, each in words; none when it passes. */
export declare function dragOutProblems(seen: unknown): string[];
export declare function connectionNeededStart(seen: { signedIn: number | null; claimed: boolean; closed: number; screen: string | null; memberTexts: number | null; state: string | null }): boolean;
export declare const CHECKS: Readonly<Record<string, Readonly<Check>>>;
export declare const CHECK: Readonly<Record<string, string>>;
export declare function runsIn(check: Readonly<Check>, mode: Mode): boolean;
export declare function checksOf(mode: Mode): string[];
export declare function undecided(mode: Mode, results: ReadonlyArray<{ name: string }>): string[];
export declare function requestKind(request: { method: string; path: string }): "sign_in" | "sign_out" | "server_request" | null;
export declare function userAgentOf(version: string): string;
export declare function userAgentProblems(requests: ReadonlyArray<{ method: string; path: string; userAgent: string | null }>, version: string): string[];
export declare function refusalLayer(address: string, violations: ReadonlyArray<{ directive: string; blocked: string }>): "the page's policy (img-src)" | "past the page's policy";
