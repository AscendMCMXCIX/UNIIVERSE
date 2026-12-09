/*
  Globals the web app's shared server code expects from Node and that a browser lacks. Imported first
  by src/main.tsx, before any web-app module evaluates.
*/
import { Buffer } from "buffer";

const g = globalThis as typeof globalThis & { Buffer?: typeof Buffer };
g.Buffer ??= Buffer;
