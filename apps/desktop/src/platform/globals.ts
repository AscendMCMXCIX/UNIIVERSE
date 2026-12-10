/*
  Globals the web app's shared server code expects from Node and that a browser lacks, and the
  settings it needs under the shell's policy. Imported first by src/main.tsx, before any web-app
  module evaluates.

  The policy the shell serves allows no eval (script-src has no 'unsafe-eval'), so zod could never
  compile its parsers with new Function here. Unless told it runs jitless, zod tries once, and the
  browser reports the refused attempt as a security policy violation although zod catches it and
  parses without compiling; jitless skips the attempt and parses the same way.
*/
import { Buffer } from "buffer";
import { config } from "zod";

const g = globalThis as typeof globalThis & { Buffer?: typeof Buffer };
g.Buffer ??= Buffer;

config({ jitless: true });
