/** Types of scripts/native-check-win32.mjs, for its unit test. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}
/** A monitor as the tool's `monitors` reports it, with the scale primaryMonitor adds. */
export interface Monitor {
  monitor: Rect;
  work: Rect;
  dpi: number;
  primary: boolean;
  scale: number;
}
/** A window as the tool's `windows` describes it. */
export interface Win32Window {
  hwnd: number;
  pid: number;
  visible: boolean;
  iconic: boolean;
  zoomed: boolean;
  title: string;
  rect: Rect;
  client: Size;
  frame: Rect | null;
  normal: Rect | null;
  dpi: number;
}
export interface Placed {
  viewable: boolean;
  zoomed: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  title: string;
  frame: Size;
  normal: Rect | null;
}
export declare const WIN32_SOURCE: string;
export declare function frameworkCompiler(env?: Record<string, string | undefined>, exists?: (path: string) => boolean): string | null;
export declare function buildWin32Tool(folder: string): { tool: string | null; problem: string | null };
export declare const OUTPUT_ENDS_WITHIN: number;
export declare function endProcessTree(pid: number | undefined, windows?: boolean): void;
export declare function runWin32Tool(
  tool: string | null,
  args: Array<string | number>,
  options?: { env?: Record<string, string | undefined>; timeout?: number; note?: (text: string) => void },
): Promise<unknown>;
export declare function parseToolAnswer(command: string, code: number | null, out: string, err?: string): unknown;
/** A process as the tool's `snapshot` gives it: its creation time a FILETIME, as a string. */
export interface SnapshotProcess {
  pid: number;
  parent: number;
  created: string | null;
  image: string | null;
  build: boolean;
}
export interface Identified {
  pid: number;
  created: string;
}
/** The tool's answer to `end`. */
export interface EndResult {
  ended: Array<{ pid: number; image: string | null }>;
  gone: number[];
  refused: Array<{ pid: number; image: string | null }>;
  survived: Array<{ pid: number; image: string | null }>;
  ms: number;
}
export declare function identity(process: { pid: number; created: string | null }): string;
export declare function processTree(snapshot: SnapshotProcess[], roots: Identified[]): SnapshotProcess[];
export declare function webViewDataFolders(commandLines: readonly string[], exeName: string): string[];
export declare function describeEnd(result: EndResult): string;
export declare function primaryMonitor(monitors: Array<Omit<Monitor, "scale">>): Monitor | null;
export declare function placedFromWin32(window: Win32Window | null): Placed | null;
export declare function normalOnScreen(normal: Rect | null, primary: Monitor): Rect | null;
export declare function fitOn(size: Size, monitor: Monitor, frame: Size, minimum: Size): Size;
export declare function centreOn(monitor: Monitor, size: Size, frame: Size): Point;
export declare function defaultPlacement(monitor: Monitor, frame: Size, sizes: { default: Size; minimum: Size }): { maximized: boolean; size: Size; position: Point };
export declare function outerRect(monitor: Monitor, position: Point, size: Size, frame: Size): Rect;
