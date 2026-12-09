/*
  Node built-ins and server-only libraries, as the desktop sees them: the names exist so that modules
  which import them still load, and any call fails loudly. Only server code paths that the desktop
  never runs (database drivers, TLS probes, image transcoding, file system helpers) reach these.
*/
function unavailable(name: string): never {
  throw new Error(`${name} is not available in the UNIIVERSE desktop app`);
}

const fn =
  (name: string) =>
  (..._args: unknown[]): never =>
    unavailable(name);

export const readFileSync = fn("fs.readFileSync");
export const writeFileSync = fn("fs.writeFileSync");
export const existsSync = fn("fs.existsSync");
export const mkdirSync = fn("fs.mkdirSync");
export const mkdtempSync = fn("fs.mkdtempSync");
export const rmSync = fn("fs.rmSync");
export const chmodSync = fn("fs.chmodSync");
export const readdirSync = fn("fs.readdirSync");
export const statSync = fn("fs.statSync");
export const join = fn("path.join");
export const relative = fn("path.relative");
export const resolve = fn("path.resolve");
export const dirname = fn("path.dirname");
export const tmpdir = fn("os.tmpdir");
export const isIP = fn("net.isIP");
export const connect = fn("tls.connect");
export const createSecureContext = fn("tls.createSecureContext");
export const deflateSync = fn("zlib.deflateSync");
export const createRequire = fn("module.createRequire");
export const execFileSync = fn("child_process.execFileSync");
export const spawn = fn("child_process.spawn");

const defaultExport = new Proxy(fn("this server library"), {
  get: (_target, prop) => (prop === "then" ? undefined : fn(`server library .${String(prop)}`)),
});
export default defaultExport;
