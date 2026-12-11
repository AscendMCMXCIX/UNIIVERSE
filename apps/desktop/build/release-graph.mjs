// @ts-check
/*
  The parity check between the desktop's two flavors (docs/2.0/decisions: the release build), on
  the module graphs their builds report (build/build-report.ts). Parity is checked on module ids and
  the configuration, never on rendered code: renaming at chunk level changes a module's code with no
  change in meaning.

  A flavor's graph joins its page build and its worker builds. Its nodes are modules, each in the
  build it belongs to (page:<module>, worker:<module>); its edges are every static and dynamic
  import, and from each module that starts a worker (WorkerBuildRecord.referencedBy) to that
  worker's entry. Its entries are the page build's entries (index.html).

  The rules (the release build's check (j)):
    1. both flavors read the same names, and say which flavor they are;
    2. the swaps: the test flavor applies every swap of the release flavor, to the same module, and
       any more of its own has its replacement under apps/desktop/src/testing/: a test entry;
    3. the release flavor holds no module of apps/desktop/src/testing/, in its page or a worker;
    4. every module only the test flavor holds is reached only through apps/desktop/src/testing/:
       without those modules, the test flavor's entries reach none of them. That covers every test
       entry: a swapped module (today the start's inputs) and a worker started from test code (the
       local copy's test worker, src/testing/db.worker.ts, in 7n);
    5. every module only the release flavor holds is reached only through the modules the test
       swaps replace (today src/platform/start-inputs.ts): without them, the release flavor's
       entries reach none of them;
    6. a module both flavors hold imports the same modules in both, a test replacement standing
       for the module it replaces;
    7. every worker build is started by a module of its page, and every module the report lists
       is reached from an entry: else the graph the rules read misses an edge, and a rule could
       pass for want of a path.
*/

/** The build report's format (build/build-report.ts writes it; the scan refuses another). */
export const REPORT_VERSION = 1;
/** The test flavor's own modules: what only test entry points may reach. */
export const TESTING_DIR = "apps/desktop/src/testing/";

/**
 * @typedef {import("./build-report.ts").PageReport} PageReport
 * @typedef {import("./build-report.ts").WorkerReport} WorkerReport
 * @typedef {import("./build-report.ts").ModuleRecord} ModuleRecord
 * @typedef {{ page: PageReport, worker: WorkerReport }} FlavorReports
 * @typedef {{ edges: Map<string, Set<string>>, entries: string[], problems: string[] }} FlavorGraph
 */

/**
 * The key a module's name is compared by: its name, in any case on Windows (as build/paths.ts
 * compares paths there).
 * @param {string} label
 * @param {boolean} windows
 */
export const labelKey = (label, windows) => (windows ? label.toLowerCase() : label);

/**
 * Whether a module is one of the test flavor's own.
 * @param {string} label
 * @param {boolean} windows
 */
export const isTesting = (label, windows) => labelKey(label, windows).startsWith(labelKey(TESTING_DIR, windows));

/** @param {string} node */
export const moduleOf = (node) => node.slice(node.indexOf(":") + 1);

/**
 * A flavor's graph, as described above, with what its reports leave unconnected.
 * @param {FlavorReports} reports
 * @param {boolean} windows
 * @returns {FlavorGraph}
 */
export function flavorGraph({ page, worker }, windows) {
  /** @type {Map<string, Set<string>>} */
  const edges = new Map();
  const problems = [];
  const node = (/** @type {string} */ build, /** @type {string} */ label) => `${build}:${labelKey(label, windows)}`;
  /** @param {string} build @param {Record<string, ModuleRecord>} modules */
  const add = (build, modules) => {
    for (const [label, record] of Object.entries(modules)) {
      const from = node(build, label);
      const targets = edges.get(from) ?? new Set();
      for (const target of [...record.importedIds, ...record.dynamicallyImportedIds]) targets.add(node(build, target));
      edges.set(from, targets);
    }
  };
  add("page", page.modules);
  for (const build of worker.builds) {
    add("worker", build.modules);
    if (!build.referencedBy.length) problems.push(`the worker ${build.entry} is started by no module of the page (build report ${worker.flavor}-worker.json)`);
    for (const referrer of build.referencedBy) {
      const from = node("page", referrer);
      if (!edges.has(from)) problems.push(`the worker ${build.entry} is started by ${referrer}, which the page's report does not hold`);
      else edges.get(from)?.add(node("worker", build.entry));
    }
  }
  for (const targets of edges.values()) for (const target of targets) if (!edges.has(target)) edges.set(target, new Set());
  return { edges, entries: page.entries.map((entry) => node("page", entry)), problems };
}

/**
 * The nodes the entries reach, never passing through a removed node.
 * @param {FlavorGraph} graph
 * @param {(node: string) => boolean} [removed]
 * @returns {Set<string>}
 */
export function reachable(graph, removed = () => false) {
  const seen = new Set();
  const queue = graph.entries.filter((entry) => graph.edges.has(entry) && !removed(entry));
  while (queue.length) {
    const next = /** @type {string} */ (queue.pop());
    if (seen.has(next)) continue;
    seen.add(next);
    for (const target of graph.edges.get(next) ?? []) if (!seen.has(target) && !removed(target)) queue.push(target);
  }
  return seen;
}

/** @param {string} label */
const withoutExtension = (label) => label.replace(/\.[^./]+$/, "");

/**
 * Where the two flavors break parity, as messages naming only modules: none when they keep it.
 * @param {{ release: FlavorReports, test: FlavorReports, flavors?: { release: string, test: string }, windows?: boolean }} input
 * @returns {string[]}
 */
export function parityProblems({ release, test, flavors = { release: "release", test: "desktop-test" }, windows = false }) {
  const problems = [];
  // 1. The same names, and the right flavors.
  for (const [want, reports] of /** @type {const} */ ([
    [flavors.release, release],
    [flavors.test, test],
  ])) {
    for (const report of [reports.page, reports.worker]) {
      if (report.flavor !== want) problems.push(`the ${want} flavor's ${report.kind} report says it is ${JSON.stringify(report.flavor)}`);
    }
  }
  const names = JSON.stringify(release.page.names);
  if ([release.worker, test.page, test.worker].some((report) => JSON.stringify(report.names) !== names)) problems.push("the four build reports count different names: build both flavors from the same .env.example");

  // 2. The swaps.
  const key = (/** @type {string} */ label) => labelKey(label, windows);
  const testSwaps = new Map(Object.entries(test.page.swaps).map(([original, replacement]) => [key(original), replacement]));
  for (const [original, replacement] of Object.entries(release.page.swaps)) {
    const theirs = testSwaps.get(key(original));
    if (theirs === undefined) problems.push(`the test flavor does not swap ${original}, which the release flavor swaps`);
    else if (key(theirs) !== key(replacement)) problems.push(`the flavors swap ${original} for different modules: ${replacement} and ${theirs}`);
  }
  const releaseOriginals = new Set(Object.keys(release.page.swaps).map(key));
  /** The test flavor's own swaps: original (no extension) → replacement. */
  const testEntries = [...testSwaps].filter(([original]) => !releaseOriginals.has(original));
  for (const [original, replacement] of testEntries) {
    if (!isTesting(replacement, windows)) problems.push(`the test flavor's own swap of ${original} has its replacement ${replacement} outside ${TESTING_DIR}`);
  }

  const releaseGraph = flavorGraph(release, windows);
  const testGraph = flavorGraph(test, windows);
  problems.push(...releaseGraph.problems.map((problem) => `release: ${problem}`), ...testGraph.problems.map((problem) => `test: ${problem}`));
  const testing = (/** @type {string} */ node) => isTesting(moduleOf(node), windows);

  // 3. No test module in the release flavor.
  for (const node of releaseGraph.edges.keys()) if (testing(node)) problems.push(`the release flavor holds ${node}, a test module`);

  // 7. Every listed module is reached from an entry.
  const releaseReached = reachable(releaseGraph);
  const testReached = reachable(testGraph);
  for (const [name, graph, reached] of /** @type {const} */ ([
    ["release", releaseGraph, releaseReached],
    ["test", testGraph, testReached],
  ])) {
    const lost = [...graph.edges.keys()].filter((node) => !reached.has(node));
    if (lost.length) problems.push(`${name}: ${lost.length} modules of the report are reached from no entry, so its graph misses an edge: ${lost.slice(0, 5).join(", ")}`);
  }

  // 4. Modules only in the test flavor: reached only through test modules.
  const testOnly = [...testGraph.edges.keys()].filter((node) => !releaseGraph.edges.has(node));
  const withoutTesting = reachable(testGraph, testing);
  for (const node of testOnly) {
    if (withoutTesting.has(node)) problems.push(`${node} is only in the test flavor, yet reached without passing through ${TESTING_DIR}`);
  }

  // 5. Modules only in the release flavor: reached only through what the test swaps replace.
  const replacedKeys = new Set(testEntries.map(([original]) => original));
  const replaced = (/** @type {string} */ node) => node.startsWith("page:") && replacedKeys.has(withoutExtension(moduleOf(node)));
  const releaseOnly = [...releaseGraph.edges.keys()].filter((node) => !testGraph.edges.has(node));
  const withoutReplaced = reachable(releaseGraph, replaced);
  for (const node of releaseOnly) {
    if (withoutReplaced.has(node)) problems.push(`${node} is only in the release flavor, yet reached without passing through a module the test flavor swaps (${testEntries.map(([original]) => original).join(", ") || "none"})`);
  }

  // 6. Shared modules import the same modules, a test replacement standing for what it replaces.
  /** Test replacement node → the release module it stands for. */
  const standsFor = new Map();
  for (const [original, replacement] of testEntries) {
    const replacedNode = [...releaseGraph.edges.keys()].find((node) => node.startsWith("page:") && withoutExtension(moduleOf(node)) === original);
    if (replacedNode) standsFor.set(`page:${key(replacement)}`, replacedNode);
  }
  for (const [node, targets] of releaseGraph.edges) {
    const theirs = testGraph.edges.get(node);
    if (!theirs) continue;
    const mine = [...targets].sort();
    const mapped = [...new Set([...theirs].map((target) => standsFor.get(target) ?? target))].sort();
    if (JSON.stringify(mine) !== JSON.stringify(mapped)) {
      const onlyRelease = mine.filter((target) => !mapped.includes(target));
      const onlyTest = mapped.filter((target) => !mine.includes(target));
      problems.push(`${node} imports differently in the two flavors: release only ${onlyRelease.join(", ") || "-"}; test only ${onlyTest.join(", ") || "-"}`);
    }
  }
  return problems;
}
