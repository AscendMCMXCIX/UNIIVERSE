/** Types of scripts/native-check-measure.mjs, for its unit test and scripts/native-check.mjs. */
export declare const LABEL_LOCAL: "local: no network, no cold start";
export declare const LABEL_SYNTHETIC: "local: synthetic data, no network, no cold start";
export declare const WHERE: "on the Windows runner, with Defender's real-time protection off";
export declare const TARGETS: Readonly<{
  frameMedianMs: 1000;
  laterMedianMs: 1500;
  laterP95Ms: 2500;
  coldMs: 3000;
  memoryMedianMs: 10_000;
  memoryP95Ms: 15_000;
  fveMs: 2000;
  shellAfterFveMs: 250;
}>;
export declare const COUNTS: Readonly<{ warm: 7; cold: 3; folder: 5; gate: 7 }>;
export declare const TAKES: Readonly<{ setup: number; launch: number; cold: number; gate: number; end: number }>;
export declare const SYNC_BYTES: 616_244;
export declare const SYNC_RATE: 10_000_000;
export declare function transferMs(bytes: number, bitsPerSecond: number): number;
export declare function filetimeToEpochMs(created: unknown): number | null;

/** What the page's watch found (watchFirstPage). */
export interface FirstPage {
  kind: "page" | "screen" | "stop" | "failed" | "none";
  /** A start screen's kind or a stop's reason: the app's own word. */
  screen: string | null;
  /** The look's time, in Unix milliseconds; null when nothing came. */
  at: number | null;
  /** The document's timeOrigin. */
  origin: number;
  already: boolean;
}
export declare function watchFirstPage(options: { named: boolean; within: number }): Promise<FirstPage>;
export declare function firstPageExpression(options: { named: boolean; within: number }): string;

export interface IpcEntry {
  command: string;
  start: number;
  end: number;
}
export interface PageTimings {
  origin: number;
  /** The app's document arrived (its navigation's responseEnd): about when WebView2's ContentLoading fires. */
  responseEnd: number | null;
  domContentLoaded: number | null;
  load: number | null;
  firstPaint: number | null;
  firstContentfulPaint: number | null;
  ipc: IpcEntry[];
}
export declare function readPageTimings(): PageTimings;
export declare const PAGE_TIMINGS: string;
export declare function checkEntry(ipc: readonly IpcEntry[]): IpcEntry | null;

/** The Win32 tool's watch (scripts/native-check-win32.cs, Watch): times in seconds of the process's age. */
export interface WatchAnswer {
  pid: number;
  created: string | null;
  found: number | null;
  lastHidden: number | null;
  hiddenLooks: number;
  shown: number | null;
  exitCode: number | null;
}
export interface LaunchFigures {
  foundMs: number | null;
  shownMs: number | null;
  /** The app's document arrived (ContentLoading, PageLoadEvent::Started): where a window shown at the frame's first paint would show. */
  documentMs: number | null;
  /** Its load ended (NavigationCompleted, PageLoadEvent::Finished): where ADR 0016's rule shows the window. */
  loadEndMs: number | null;
  framePaintMs: number | null;
  checkEndMs: number | null;
  checkMs: number | null;
  firstPageMs: number | null;
  reached: boolean;
  late: boolean;
  outcome: FirstPage["kind"];
  screen: string | null;
  reloaded: boolean;
}
export declare function launchFigures(raw: { watch: WatchAnswer | null; page: FirstPage | null; timings: PageTimings | null }): LaunchFigures;

export interface GatePart {
  copy: "disk" | "memory";
  waitedMs: number;
  fveMs: number | null;
  shellMs: number | null;
}
export interface GateStart extends GatePart {
  /** In a Disk start, the window's folder's own reading (a second mode): how long it waited; null in a Memory start. */
  webFolderMs: number | null;
  full: GatePart;
}
export declare function gateStart(line: string): GateStart | null;

export declare const PURGE_SOURCE: string;
export declare function purgeAnswer(line: string): { ok: boolean; privilege: boolean; flushed: string; purged: string } | null;
export declare function buildPurgeTool(folder: string): { tool: string; problem: null } | { tool: null; problem: string };
export declare function runPurge(tool: string): { ok: boolean; why: string | null };

export declare function memoryLeft(own: { median: number; p95: number }): { transferMs: number; medianLeftMs: number; p95LeftMs: number };
export declare function folderOutcome(figures: { memoryMedianMs: number | null; memoryP95Ms: number | null; frameMedianMs: number | null }): { outcome: "fresh" | "kept" | null; why: string[] };

/** One measured launch, as the context makes it: the app launched, its first page awaited, its timings read, then closed. */
export interface RawLaunch {
  watch: WatchAnswer | null;
  page: FirstPage | null;
  timings: PageTimings | null;
  /** Whether it closed as a member closes it. */
  closed: boolean;
  /** What went wrong, if anything, in words without a path. */
  why: string | null;
}
/** What native-check.mjs gives the series (on Windows, in the disk pass). */
export interface MeasureContext {
  windows: boolean;
  inDiskPass: () => boolean;
  /** Milliseconds since the step began. */
  elapsedMs: () => number;
  /** The step's limit, in milliseconds. */
  limitMs: number;
  reset: () => Promise<{ ok: boolean; why: string | null }>;
  diskPass: (action: "RemovePath" | "AddPath") => Promise<{ ok: boolean; note: string }>;
  /** A new member signed in and the app's page opened (through the notice in a Disk start), then the app closed: the start's copy mode, or why not. */
  signIn: () => Promise<{ copy: "disk" | "memory" | null; why: string | null }>;
  /** One launch: `named`, the member's page awaited (else the sign-in page); `folder`, a web view folder of the check's own (WEBVIEW2_USER_DATA_FOLDER). */
  launch: (options: { named: boolean; folder: string | null }) => Promise<RawLaunch>;
  /** The standby list purged. */
  purge: () => Promise<{ ok: boolean; why: string | null }>;
  /** gate_probe --start, with TEMP as the launches have it. */
  gate: () => Promise<GateStart | null>;
  /** The kept folder for the Memory start's signed-out launches (never printed). */
  keptFolder: () => string;
  note: (line: string) => void;
}
export interface Measured {
  disk: { gate: GateStart[]; warm: LaunchFigures[]; cold: LaunchFigures[] };
  memory: { gate: GateStart[]; fresh: LaunchFigures[]; kept: LaunchFigures[]; warm: LaunchFigures[]; cold: LaunchFigures[] };
  gateUnread: number;
  purges: number;
  problems: string[];
  stopped: string | null;
}
export declare function measureStarts(context: MeasureContext): Promise<Measured>;
export declare function describeMeasured(measured: Measured): string[];
