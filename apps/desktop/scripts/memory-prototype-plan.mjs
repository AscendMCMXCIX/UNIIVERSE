// @ts-check
/*
  The memory-only prototype's plan (PLAN-phase8 8ac; ADR 0022's decision 6): what scripts/make-scale-data.ts
  lays over the web demo's synthetic accounts, and what scripts/memory-prototype.mjs makes of its
  readings. Pure: no database, no clock, no process of its own.
    - The volume is production's at the audit of 3 Nov 2026 (docs/DATA_PIPELINES.md: 4,951 stored
      account games for 3,670 distinct games; docs/2.0/SYNC.md, "At production's volume"), over one
      account for each of the team's about 11 members (ADR 0022). Never production's data: the demo's
      synthetic rows, copied.
    - The hour's pulls: one account's refresh every 3 minutes, as the account sync writes one.
    - The figures: a summary of each measurement, each labelled "local: synthetic data, no network,
      no cold start" (8w: ADR 0022's label, as the native check's own measurements have it).
    - The pictures the page asks the app's image scheme for, by kind: members' avatars and banners
      are P's (encryption-gate.md §6.3), fetched again at each Memory start.
    - The whole app's memory, read from the system's processes: on Linux the browser's processes'
      private pages (smaps_rollup), on Windows the shell's and WebView2's private working sets.
*/
import { processTree } from "./native-check-win32.mjs";

/** The audit's counts, and the members' accounts its games are spread over. */
export const AUDIT = Object.freeze({ accountGames: 4951, distinctGames: 3670, accounts: 11 });

/** What every figure of the prototype says it is: no network, and no server's cold start (ADR 0022). */
export const LABEL = "local: synthetic data, no network, no cold start";

/**
 * The kind of a picture the page asks the app's image scheme for (src/platform/image-src.ts: the
 * shell's address for it, http(s)://imagecache.localhost/ or imagecache://localhost/, then the path):
 * a member's avatar or banner (the server's routes, public or not: P's, encryption-gate.md §6.3), the
 * team's branding, Data Dragon's or CommunityDragon's art, or another; null for an address that is
 * not the scheme's.
 * @param {string} url
 * @returns {"avatar" | "banner" | "branding" | "ddragon" | "cdragon" | "other" | null}
 */
export function pictureKind(url) {
  const match = /^(?:https?:\/\/imagecache\.localhost(?::\d{1,5})?|imagecache:\/\/localhost)\/(.*)$/.exec(url);
  if (!match) return null;
  const path = match[1];
  if (path.startsWith("ddragon/")) return "ddragon";
  if (path.startsWith("cdragon/")) return "cdragon";
  if (/^server\/api\/(?:public\/)?avatars\//.test(path)) return "avatar";
  if (/^server\/api\/(?:public\/)?card-banners\//.test(path)) return "banner";
  if (path.startsWith("server/api/branding/")) return "branding";
  return "other";
}

/**
 * Which accounts played each game: `distinctGames` games, `accountGames` account games in all, over
 * `accounts` accounts. accountGames - distinctGames of the games were played by two of the accounts
 * together (a premade), spread evenly through the list; the accounts take the rows in turn, so each
 * has its share within one game, and the two of a game played together are different accounts.
 * @param {{ distinctGames: number, accountGames: number, accounts: number }} counts
 * @returns {number[][]} for each game, newest first, the indexes of the accounts that played it
 */
export function gamePlan({ distinctGames, accountGames, accounts }) {
  if (!(accountGames >= distinctGames && accountGames <= 2 * distinctGames)) throw new Error(`account games must be between the games and twice the games (${distinctGames}, ${accountGames})`);
  const together = accountGames - distinctGames;
  if (together > 0 && accounts < 2) throw new Error("a game played together needs two accounts");
  /** @type {number[][]} */
  const plan = [];
  let row = 0;
  for (let game = 0; game < distinctGames; game++) {
    const two = Math.floor(((game + 1) * together) / distinctGames) > Math.floor((game * together) / distinctGames);
    const first = row++ % accounts;
    plan.push(two ? [first, row++ % accounts] : [first]);
  }
  return plan;
}

/**
 * The pulls of `minutes` of use: one every `every` minutes, at its end, each the refresh of the next
 * account in turn.
 * @param {{ minutes: number, every: number, accounts: number }} options
 * @returns {{ minute: number, account: number }[]}
 */
export function pullPlan({ minutes, every, accounts }) {
  if (!(every > 0) || !(accounts > 0)) throw new Error("a pull plan needs an interval and accounts");
  const pulls = [];
  for (let i = 0; (i + 1) * every <= minutes; i++) pulls.push({ minute: (i + 1) * every, account: i % accounts });
  return pulls;
}

/**
 * A measurement's count, median, 95th percentile (nearest rank), least and most; null for none.
 * @param {readonly number[]} values
 */
export function summary(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  return { n, median, p95: sorted[Math.ceil(0.95 * n) - 1], min: sorted[0], max: sorted[n - 1] };
}

/**
 * One figure as the prototype prints it: milliseconds whole, bytes as MB (MiB), always with LABEL.
 * @param {string} name
 * @param {number | null | undefined} value
 * @param {"ms" | "MB"} unit
 */
export function figure(name, value, unit) {
  const shown = value === null || value === undefined || !Number.isFinite(value) ? "not read" : unit === "ms" ? `${Math.round(value)} ms` : `${(value / 1048576).toFixed(1)} MB`;
  return `${name}: ${shown} (${LABEL})`;
}

/**
 * A process's private memory on Linux, in bytes: its private pages, clean and dirty (its unique set
 * size), from /proc/<pid>/smaps_rollup; null when the file says neither.
 * @param {string} rollup
 */
export function ussBytes(rollup) {
  let kb = 0;
  let found = false;
  for (const line of rollup.split("\n")) {
    const match = /^Private_(?:Clean|Dirty):\s+(\d+) kB$/.exec(line.trim());
    if (match) {
      kb += Number(match[1]);
      found = true;
    }
  }
  return found ? kb * 1024 : null;
}

/**
 * A browser process's kind, from its command line: Chromium's --type (renderer, gpu-process, utility
 * and the rest), "browser" for the browser itself (msedgewebview2.exe or chrome without one), else
 * the executable's own name. Nothing else of the command line.
 * @param {string | null | undefined} commandLine
 * @param {string} name the executable's file name
 */
export function processKind(commandLine, name) {
  const type = /--type=([\w-]+)/.exec(commandLine ?? "")?.[1];
  if (type) return type;
  return /^(?:msedgewebview2\.exe|chrome|chromium|headless_shell|chrome-headless-shell)$/i.test(name) ? "browser" : name;
}

/**
 * Process `root` and every process under it, by parent, from one reading of the system's processes
 * (/proc/<pid>/stat, read while the root runs); none when the root is not among them.
 * @param {readonly { pid: number, ppid: number }[]} stats
 * @param {number} root
 * @returns {number[]}
 */
export function linuxTree(stats, root) {
  if (!stats.some((s) => s.pid === root)) return [];
  const tree = [root];
  for (let i = 0; i < tree.length; i++) for (const s of stats) if (s.ppid === tree[i] && s.pid !== tree[i] && !tree.includes(s.pid)) tree.push(s.pid);
  return tree;
}

/**
 * The whole app's memory on Windows: the private working sets of the shell's process and of every
 * process it started (WebView2's browser, renderers, GPU and utility processes) and theirs, summed.
 * From one reading of Win32_Process (ProcessId, ParentProcessId, CreationDate as a FILETIME) and one
 * of Win32_PerfRawData_PerfProc_Process (IDProcess, WorkingSetPrivate); the tree follows parents by id
 * and creation time (native-check-win32.mjs, processTree), as Windows reuses ids. `unread` counts the
 * tree's processes the counters did not list (started after their reading); `kinds` sums the bytes by
 * each process's Kind (processKind), where the reading gives one. `committed` sums their private
 * bytes (PrivateBytes, the memory each has committed), which Windows does not take back when it trims
 * a working set: run 50466646710's renderer kept 191 MB of PGlite's heap while its private working set
 * fell to 207 MB within the hour. It is null when a process of the tree was read without it.
 * @param {readonly { ProcessId: number, ParentProcessId: number, Created: string | null, Kind?: string }[]} processes
 * @param {readonly { IDProcess: number, WorkingSetPrivate: number | string, PrivateBytes?: number | string }[]} perf
 * @param {number} shell the shell's process id
 */
export function windowsAppMemory(processes, perf, shell) {
  const snapshot = processes.map((p) => ({ pid: p.ProcessId, parent: p.ParentProcessId, created: p.Created }));
  const own = snapshot.find((p) => p.pid === shell && p.created !== null);
  /** @type {Record<string, number>} */
  const kinds = {};
  if (!own) return { processes: 0, bytes: 0, committed: null, unread: 0, kinds };
  const tree = processTree(snapshot, [{ pid: shell, created: own.created }]);
  const sets = new Map(perf.map((p) => [p.IDProcess, Number(p.WorkingSetPrivate)]));
  const privates = new Map(perf.map((p) => [p.IDProcess, p.PrivateBytes === undefined || p.PrivateBytes === null || p.PrivateBytes === "" ? NaN : Number(p.PrivateBytes)]));
  const kindOf = new Map(processes.map((p) => [p.ProcessId, p.Kind ?? "process"]));
  let bytes = 0;
  /** @type {number | null} */
  let committed = 0;
  let unread = 0;
  for (const process of tree) {
    const set = sets.get(process.pid);
    if (set === undefined) unread++;
    else {
      bytes += set;
      const kind = kindOf.get(process.pid) ?? "process";
      kinds[kind] = (kinds[kind] ?? 0) + set;
      const privateBytes = privates.get(process.pid) ?? NaN;
      committed = committed !== null && Number.isFinite(privateBytes) ? committed + privateBytes : null;
    }
  }
  return { processes: tree.length, bytes, committed: tree.length - unread > 0 ? committed : null, unread, kinds };
}
