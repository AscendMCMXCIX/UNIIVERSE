/** Types of scripts/local-server.mjs, for its unit test and the type check. */
import type { ChildProcess, SpawnOptions } from "node:child_process";
import type { Sql } from "postgres";

export declare const ROOT: string;
export declare const NEXT_BIN: string;
export declare const MIGRATIONS: Array<{ idx: number; tag: string; hash: string; statements: string[] }>;
export declare const RECORD_PORT: number;
export declare const SERVER_ANSWERS_WITHIN: number;
export declare const ENDED_WITHIN: number;

export declare function databaseHostProblem(databaseUrl: string, env?: Record<string, string | undefined>): string | null;
export declare function listenHostProblem(host: string): string | null;
export declare function serverEnvironment(
  base: Record<string, string | undefined>,
  options: { databaseUrl: string; secret: string; extra?: Record<string, string> },
): Record<string, string | undefined>;

export interface Launch {
  command: string;
  args: string[];
  options: SpawnOptions;
}
export declare function serverLaunch(options: { host: string; port: number; env: Record<string, string | undefined>; platform?: string }): {
  command: string;
  args: string[];
  options: { cwd: string; env: Record<string, string | undefined>; stdio: ["ignore", "pipe", "pipe"]; windowsHide: true; detached: boolean };
};
export declare function win32Tool(): Promise<{ tool: string | null; problem: string | null }>;

export interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
}
/** A process the harness started: its handle, its exit, and on Windows its id and creation time. */
export interface Launched {
  child: ChildProcess;
  command: string;
  exited: Promise<Exit>;
  root: Promise<{ pid: number; created: string } | null>;
  windows: boolean;
  state: { exit: Exit | null };
}
export declare function launchProcess(launch: Launch, handlers?: { output?: (chunk: string) => void; windows?: boolean }): Launched;
export declare function endLaunched(launched: Launched, options?: { within?: number; note?: (line: string) => void }): Promise<void>;

export declare function printableOutput(text: string, migrations?: ReadonlyArray<{ idx: number; tag: string }>, limits?: { lines?: number; length?: number }): string;
export interface Ledger {
  migrations: number;
  recorded: number;
  pending: number[];
  changed: number[];
  unknown: number;
}
export declare function ledgerAgainst(rows: ReadonlyArray<{ tag: string; hash: string }>, migrations?: ReadonlyArray<{ idx: number; tag: string; hash: string }>): Ledger;

export declare function hashPasswordLikeTheApp(password: string): Promise<string>;
export declare const MEMBER_KINDS: Readonly<{
  normal: Readonly<{ active: true; temporary: false; setUp: true; admin: false; certification: false }>;
  temporary: Readonly<{ active: true; temporary: true; setUp: true; admin: false; certification: false }>;
  unfinished: Readonly<{ active: true; temporary: false; setUp: false; admin: false; certification: false }>;
  inactive: Readonly<{ active: false; temporary: false; setUp: true; admin: false; certification: false }>;
  administrator: Readonly<{ active: true; temporary: false; setUp: true; admin: true; certification: false }>;
  certification: Readonly<{ active: true; temporary: false; setUp: true; admin: false; certification: true }>;
}>;
export type MemberKind = keyof typeof MEMBER_KINDS;
/** The certification account as 8z's module names it, its window's length and password alphabet, and a desktop session's 24 hours. */
export declare const CERTIFICATION_ACCOUNT: Readonly<{ username: string; displayName: string; windowDays: number; alphabet: string; sessionMaxAgeMs: number }>;
/**
 * A synthetic account: its username and password are kept on it, not enumerable, and never printed. The
 * certification account (kind certification) has no profile (playerId null), and its password is its window's.
 */
export interface SyntheticMember {
  id: string;
  playerId: string | null;
  kind: MemberKind;
  readonly username: string;
  readonly password: string;
}
type SqlTag = (strings: TemplateStringsArray, ...values: never[]) => Promise<ReadonlyArray<Record<string, unknown>>>;
export declare function createSyntheticMember(sql: SqlTag, options?: { kind?: MemberKind }): Promise<SyntheticMember>;
/** Closes the certification account's window by SQL, as 8z's "Switch off now" does: whether it closed, and how many sessions ended. */
export declare function closeSyntheticWindow(sql: SqlTag & { begin: <T>(work: (tx: SqlTag) => Promise<T>) => Promise<T> }): Promise<{ closed: boolean; ended: number }>;

/** What the recording keeps as the path of a request whose path holds a desktop token's shape. */
export declare const WITHHELD_PATH: string;
export interface RecordedRequest {
  method: string;
  path: string;
  requestHeaders: string[];
  responseHeaders: string[];
  status: number | null;
  /** The User-Agent starts with the desktop's product token and a version (`UNIIVERSE-Desktop/<version>`), as the server reads it. */
  desktopAgent: boolean;
  /** The request's whole target, its query included, holds a desktop token's shape as text, percent-encoded or in base64. */
  tokenInTarget: boolean;
}
export interface RecordingProxy {
  origin: string;
  port: number;
  requests(): RecordedRequest[];
  close(): Promise<void>;
}
export declare function startRecordingProxy(options: { host?: string; port?: number; upstream: { host: string; port: number }; records?: RecordedRequest[] }): Promise<RecordingProxy>;

export interface LocalServer {
  origin: string;
  serverOrigin: string;
  database: string;
  version: string;
  sql: Sql;
  ledger: Ledger;
  output(): string;
  requests(): RecordedRequest[];
  restart(): Promise<void>;
  /** Stops the server as a member's PC meets a stopped one: the proxy closed, next start ended; the database stays (LM14, LM18). */
  halt(): Promise<void>;
  /** Starts both again after halt, on the same ports and database; the recording goes on. */
  resume(): Promise<void>;
  stop(): Promise<void>;
}
export declare function startLocalServer(options: {
  databaseUrl: string;
  port: number;
  host?: string;
  record?: boolean | { port?: number } | null;
  env?: Record<string, string>;
  note?: (line: string) => void;
  within?: number;
}): Promise<LocalServer>;
