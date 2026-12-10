import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/*
  The server's environment, as the desktop build sees it (vite.config.ts, define). The web's server
  code reads its configuration from process.env. The desktop has no server environment, and its
  bundle is to carry no server variable: no value, and where the build can help it, no name. So at
  build time, in both flavors alike:
    - process.env is an empty object: a read through it (`env = process.env`, then `env.NAME`) finds
      nothing;
    - process.env.NAME is undefined for every name the server can be configured with: each name of
      .env.example (commented out or not) and each process.env.NAME read in the web's own code
      (src/, its non-test .ts and .tsx files, read when the config loads). A direct read folds away
      with no trace of its name, and so does the branch it guards: the demo's test hooks
      (src/server/demo/test-hooks.ts) and the browser tests' Riot stand-in
      (src/server/riot/browser-test.ts) stay off;
    - four values are fixed (FIXED_ENV).
  A read through an `env = process.env` parameter keeps the property's name, with no value
  (src/server/auth/signup.ts, src/server/riot/credential.ts, src/server/riot/static/shard-names.ts
  and others): those names are the release scan's to account for, not the define's.
*/

/** The variables whose desktop value is fixed, by name, with the reason. */
export const FIXED_ENV: Readonly<Record<string, string | undefined>> = Object.freeze({
  // Both flavors are production builds (React, the error pages and the logs read it).
  NODE_ENV: "production",
  // No Next.js build phase: the desktop's pages run in the app, never at a build.
  NEXT_PHASE: "",
  // The desktop measures no field metrics: they stay the website's (src/server/observability/web-vitals.ts).
  UNIIVERSE_FIELD_METRICS: "off",
  // Not a Vercel deployment.
  VERCEL: undefined,
});

/** A variable's name, as .env.example and the code write it. */
const NAME = "[A-Za-z_][A-Za-z0-9_]*";
/** A line of .env.example that names a variable, commented out or not: `NAME=` or `# NAME=`. */
const ENV_LINE = new RegExp(`^[ \\t]*(?:#[ \\t]*)?(?:export[ \\t]+)?(${NAME})[ \\t]*=`, "gm");
/** A direct read in code: process.env.NAME, process.env?.NAME, or process.env["NAME"]; not a call of process.env's own methods. */
const READ = new RegExp(`\\bprocess\\.env(?:\\??\\.(${NAME})\\b(?!\\s*\\()|\\s*\\[\\s*(["'\`])(${NAME})\\2\\s*\\])`, "g");

/** The variable names .env.example lists, in its order, commented out or not. */
export function envExampleNames(text: string): string[] {
  return [...new Set([...text.matchAll(ENV_LINE)].map((match) => match[1]!))];
}

/** The variable names a module's text reads directly from process.env. */
export function processEnvReads(text: string): string[] {
  return [...new Set([...text.matchAll(READ)].map((match) => (match[1] ?? match[3])!))];
}

/** The web's code: every .ts and .tsx file under a folder, but its tests (and declaration files). */
export function webSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : webSourceFiles(file);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [file] : [];
  });
}

export interface ServerEnvInputs {
  /** The web's src/. */
  srcRoot: string;
  /** The repository's .env.example. */
  envExample: string;
}

/** The names the define folds to undefined: .env.example's and the web's direct reads, sorted. */
export function serverEnvNames({ srcRoot, envExample }: ServerEnvInputs): string[] {
  const names = new Set(envExampleNames(readFileSync(envExample, "utf8")));
  for (const file of webSourceFiles(srcRoot)) {
    const text = readFileSync(file, "utf8");
    if (text.includes("process")) for (const name of processEnvReads(text)) names.add(name);
  }
  return [...names].sort();
}

/** Vite's define for the server's environment: process.env empty, every server name undefined, the fixed four. */
export function serverEnvDefines(inputs: ServerEnvInputs): Record<string, string> {
  const define: Record<string, string> = { "process.env": "{}" };
  for (const name of serverEnvNames(inputs)) define[`process.env.${name}`] = "undefined";
  for (const [name, value] of Object.entries(FIXED_ENV)) define[`process.env.${name}`] = value === undefined ? "undefined" : JSON.stringify(value);
  return define;
}
