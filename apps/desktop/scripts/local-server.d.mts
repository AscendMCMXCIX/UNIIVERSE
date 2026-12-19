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
  normal: Readonly<{ active: true; temporary: false; setUp: true }>;
  temporary: Readonly<{ active: true; temporary: true; setUp: true }>;
  unfinished: Readonly<{ active: true; temporary: false; setUp: false }>;
  inactive: Readonly<{ active: false; temporary: false; setUp: true }>;
}>;
export type MemberKind = keyof typeof MEMBER_KINDS;
/** A synthetic member: its username and password are kept on it, not enumerable, and never printed. */
export interface SyntheticMember {
  id: string;
  playerId: string;
  kind: MemberKind;
  readonly username: string;
  readonly password: string;
}
export declare function createSyntheticMember(
  sql: (strings: TemplateStringsArray, ...values: never[]) => Promise<ReadonlyArray<Record<string, unknown>>>,
  options?: { kind?: MemberKind },
): Promise<SyntheticMember>;

export interface RecordedRequest {
  method: string;
  path: string;
  requestHeaders: string[];
  responseHeaders: string[];
  status: number | null;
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
