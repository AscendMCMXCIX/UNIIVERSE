import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  LAUNCH_TEMP,
  LOCAL_CHECKS,
  LOCAL_STEPS,
  MOUNT_KEEPS,
  SERVER_MODES,
  dataFolderProblem,
  describeReset,
  describeReading,
  diskOffVerdict,
  diskOnVerdict,
  diskPassState,
  emptyFolder,
  folderHolds,
  gateReading,
  lm0,
  lm19,
  localChecksOf,
  localStep,
  openLogin,
  namesHost,
  namesIdentifier,
  processesNaming,
  reset,
  resetRefusal,
  serverMode,
  type Lm19Context,
  type LocalContext,
  type ResetOperations,
} from "./native-check-local.mjs";

/*
  The native check's local mode (PLAN-phase8 8c, K9 and K16; desktop-session.md §3.19): its options,
  its checks by step, the reset between checks and its refusals, the credential names it counts and
  deletes, the disk pass's state and status, and LM0 with a stand-in harness. LM0 itself runs on
  Windows, in the Desktop workflow's dispatch-only step "Local mode A".
*/

const folders: string[] = [];
const scratch = () => {
  const folder = mkdtempSync(join(tmpdir(), "native-check-local-"));
  folders.push(folder);
  return folder;
};
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("the options", () => {
  it("runs the synthetic server unless --server local, and refuses anything else", () => {
    expect(SERVER_MODES).toEqual(["synthetic", "local"]);
    expect(serverMode(["node", "native-check.mjs"])).toBe("synthetic");
    expect(serverMode(["node", "native-check.mjs", "--server", "synthetic"])).toBe("synthetic");
    expect(serverMode(["node", "native-check.mjs", "--server", "local"])).toBe("local");
    for (const value of [undefined, "", "Local", "remote", "--build"]) {
      expect(() => serverMode(["node", "native-check.mjs", "--server", ...(value === undefined ? [] : [value])]), String(value)).toThrow(/synthetic or local/);
    }
  });

  it("names --origin when given an origin, as --server took before, and never repeats it", () => {
    let message = "";
    try {
      serverMode(["node", "native-check.mjs", "--server", "http://127.0.0.1:3999"]);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/--origin/);
    expect(message).not.toContain("3999");
  });

  it("takes a step, A or B, in local mode only: A by default", () => {
    expect(LOCAL_STEPS).toEqual(["A", "B"]);
    expect(localStep(["--server", "local"], "local")).toBe("A");
    expect(localStep(["--server", "local", "--step", "B"], "local")).toBe("B");
    expect(localStep([], "synthetic")).toBeNull();
    expect(() => localStep(["--step", "A"], "synthetic")).toThrow(/local mode/);
    expect(() => localStep(["--server", "local", "--step", "C"], "local")).toThrow(/A or B/);
    expect(() => localStep(["--server", "local", "--step"], "local")).toThrow(/A or B/);
  });

  it("gives each step its own checks, LM0 in step A", () => {
    expect(LOCAL_CHECKS.lm0!.step).toBe("A");
    expect(LOCAL_CHECKS.lm0!.name).toMatch(/^LM0: /);
    expect(localChecksOf("A")).toContain(LOCAL_CHECKS.lm0!.name);
    expect(localChecksOf("B")).not.toContain(LOCAL_CHECKS.lm0!.name);
    // Every check in exactly one step, each name once.
    const all = [...localChecksOf("A"), ...localChecksOf("B")];
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(Object.keys(LOCAL_CHECKS).length);
  });
});

describe("the credentials a reset counts and deletes", () => {
  const ID = "app.uniiverse.desktop";
  it("names the identifier in phase 7's Windows target, phase 8's targets and the Linux keyring's description", () => {
    for (const target of [
      "desktop-session@127.0.0.1.app.uniiverse.desktop",
      "desktop-session:app.uniiverse.desktop@127.0.0.1:3000.UNIIVERSE",
      "desktop-session-end:app.uniiverse.desktop@127.0.0.1:3000.UNIIVERSE",
      "keyring:desktop-session@127.0.0.1@app.uniiverse.desktop",
    ]) {
      expect(namesIdentifier(target, ID), target).toBe(true);
    }
  });

  it("never names another build's: the test shell's identifier, a longer or shorter one, or the name in passing", () => {
    for (const target of [
      "desktop-session@127.0.0.1.app.uniiverse.desktop.test",
      "desktop-session:app.uniiverse.desktop.test@127.0.0.1:3000.UNIIVERSE",
      "keyring:desktop-session@127.0.0.1@app.uniiverse.desktop.test",
      "desktop-session@127.0.0.1.xapp.uniiverse.desktop",
      "desktop-session@127.0.0.1.uniiverse.desktop",
      "app.uniiverse.desktopx",
      "git:https://github.com",
      "",
    ]) {
      expect(namesIdentifier(target, ID), target).toBe(false);
    }
    expect(namesIdentifier("desktop-session@127.0.0.1.app.uniiverse.desktop.test", "app.uniiverse.desktop.test")).toBe(true);
  });

  it("names the host after an @, with or without its port", () => {
    expect(namesHost("desktop-session@127.0.0.1.app.uniiverse.desktop", "127.0.0.1")).toBe(true);
    expect(namesHost("desktop-session:app.uniiverse.desktop@127.0.0.1:3000.UNIIVERSE", "127.0.0.1")).toBe(true);
    expect(namesHost("desktop-session:app.uniiverse.desktop@127.0.0.1:3000.UNIIVERSE", "127.0.0.1:3000")).toBe(true);
    expect(namesHost("keyring:desktop-session@127.0.0.1@app.uniiverse.desktop", "127.0.0.1")).toBe(true);
    expect(namesHost("desktop-session@127.0.0.10.app.uniiverse.desktop", "127.0.0.1")).toBe(false);
    expect(namesHost("desktop-session:app.uniiverse.desktop@127.0.0.1:3001.UNIIVERSE", "127.0.0.1:3000")).toBe(false);
    expect(namesHost("desktop-session.127.0.0.1.app.uniiverse.desktop", "127.0.0.1")).toBe(false);
  });
});

describe("the app's processes, by their command lines", () => {
  it("counts each process whose command line names the app's folder or its program, as Windows compares paths", () => {
    const lines = [
      String.raw`"C:\a\target\release\uniiverse.exe"`,
      String.raw`"C:\Program Files (x86)\Microsoft\EdgeWebView\Application\msedgewebview2.exe" --user-data-dir="C:\Users\runner\AppData\Local\app.uniiverse.desktop\EBWebView" --webview-exe-name=uniiverse.exe`,
      String.raw`"C:\Program Files (x86)\Microsoft\EdgeWebView\Application\msedgewebview2.exe" --user-data-dir="C:\Users\runner\AppData\Local\app.uniiverse.desktop.test\EBWebView"`,
      String.raw`C:\Windows\explorer.exe`,
      null,
    ];
    const needles = [String.raw`C:\a\target\release\uniiverse.exe`, String.raw`C:\Users\runner\AppData\Local\APP.uniiverse.desktop`];
    expect(processesNaming(lines, needles, { windows: true })).toBe(2);
    // Elsewhere paths are compared as they are.
    expect(processesNaming(["/tmp/run/target/release/uniiverse", "/tmp/run/TARGET/release/uniiverse"], ["/tmp/run/target/release/uniiverse"], { windows: false })).toBe(1);
  });

  it("never counts the folder's longer namesakes", () => {
    const lines = [String.raw`x.exe --user-data-dir="C:\Users\r\AppData\Local\app.uniiverse.desktop.test\EBWebView"`, String.raw`x.exe C:\Users\r\AppData\Local\app.uniiverse.desktopx`];
    expect(processesNaming(lines, [String.raw`C:\Users\r\AppData\Local\app.uniiverse.desktop`], { windows: true })).toBe(0);
    expect(processesNaming([String.raw`x.exe C:\Users\r\AppData\Local\app.uniiverse.desktop`], [String.raw`C:\Users\r\AppData\Local\app.uniiverse.desktop`], { windows: true })).toBe(1);
  });
});

describe("the folder a reset may remove", () => {
  const LOCAL = String.raw`C:\Users\runner\AppData\Local`;
  it("on Windows, only %LOCALAPPDATA%\\<identifier>", () => {
    const windows = { windows: true, localAppData: LOCAL, identifier: "app.uniiverse.desktop", scratch: String.raw`C:\t\run` };
    expect(dataFolderProblem(String.raw`C:\Users\runner\AppData\Local\app.uniiverse.desktop`, windows)).toBeNull();
    expect(dataFolderProblem(String.raw`c:\users\RUNNER\appdata\local\APP.UNIIVERSE.DESKTOP`, windows)).toBeNull();
    for (const folder of [LOCAL, String.raw`C:\Users\runner`, "C:\\", String.raw`C:\Users\runner\AppData\Local\app.uniiverse.desktop\EBWebView`, String.raw`C:\Users\runner\AppData\Local\app.uniiverse.desktop.test`, String.raw`C:\Users\runner\AppData\Local\..\Local\app.uniiverse.desktop`, ""]) {
      expect(dataFolderProblem(folder, windows), folder).not.toBeNull();
    }
    expect(dataFolderProblem(String.raw`C:\Users\runner\AppData\Local\app.uniiverse.desktop`, { ...windows, identifier: "" })).not.toBeNull();
    expect(dataFolderProblem(String.raw`C:\Users\runner\AppData\Local\app.uniiverse.desktop`, { ...windows, localAppData: "" })).not.toBeNull();
  });

  it("elsewhere, only a launch's folder for the identifier inside the run's own folder", () => {
    const linux = { windows: false, localAppData: "", identifier: "app.uniiverse.desktop", scratch: "/tmp/uniiverse-native-check-abc" };
    expect(dataFolderProblem("/tmp/uniiverse-native-check-abc/local/app.uniiverse.desktop", linux)).toBeNull();
    for (const folder of ["/tmp/uniiverse-native-check-abc", "/tmp/uniiverse-native-check-abc/local", "/home/user/.local/share/app.uniiverse.desktop", "/tmp/uniiverse-native-check-abc/../x/app.uniiverse.desktop", "/tmp/uniiverse-native-check-abcd/app.uniiverse.desktop"]) {
      expect(dataFolderProblem(folder, linux), folder).not.toBeNull();
    }
  });
});

describe("the reset's refusals", () => {
  it("outside CI, refuses at its first run if the app's data folder is there or a credential names the identifier", () => {
    expect(resetRefusal({ ci: false, first: true, folderThere: true, credentials: 0 })).toMatch(/data folder/);
    expect(resetRefusal({ ci: false, first: true, folderThere: false, credentials: 1 })).toMatch(/credential/);
    expect(resetRefusal({ ci: false, first: true, folderThere: false, credentials: 0 })).toBeNull();
    // What the check made itself: every reset after the first.
    expect(resetRefusal({ ci: false, first: false, folderThere: true, credentials: 2 })).toBeNull();
    // A CI runner is the check's own.
    expect(resetRefusal({ ci: true, first: true, folderThere: true, credentials: 3 })).toBeNull();
  });

  /** A stand-in machine: the app's processes, its folder, its credentials and the throttle's rows, with each operation logged. */
  const machine = (state: { processes: number; folder: boolean; credentials: number; failures: number }, faults: Partial<Record<"processes" | "folder" | "credentials" | "failures", boolean>> = {}) => {
    const calls: string[] = [];
    const ops: ResetOperations = {
      processes: async () => (calls.push("processes"), state.processes),
      endProcesses: async () => {
        calls.push("endProcesses");
        if (!faults.processes) state.processes = 0;
      },
      folderThere: () => (calls.push("folderThere"), state.folder),
      clearFolder: async () => {
        calls.push("clearFolder");
        if (!faults.folder) state.folder = false;
      },
      credentials: async () => (calls.push("credentials"), state.credentials),
      deleteCredentials: async () => {
        calls.push("deleteCredentials");
        const deleted = faults.credentials ? 0 : state.credentials;
        state.credentials -= deleted;
        return deleted;
      },
      clearAuthFailures: async () => {
        calls.push("clearAuthFailures");
        const cleared = faults.failures ? 0 : state.failures;
        state.failures -= cleared;
        return { cleared, left: state.failures };
      },
    };
    return { ops, calls, state };
  };
  /**
   * The app's last writes as it is ended (RV-H-1): a sign-in that lands, or a launch's first files,
   * as the reset ends its processes. Its folder and one credential, there only once it has ended.
   */
  const writesAsItEnds = (ops: ResetOperations, state: { folder: boolean; credentials: number }) => {
    const end = ops.endProcesses;
    ops.endProcesses = async () => {
      await end();
      state.folder = true;
      state.credentials += 1;
    };
  };

  it("ends the app's processes first, then removes its folder, deletes its credentials and clears the throttle's rows, and says so in counts", async () => {
    const { ops, calls } = machine({ processes: 3, folder: true, credentials: 2, failures: 4 });
    const result = await reset(ops, { ci: true, first: true });
    expect(result.ok).toBe(true);
    expect(calls.indexOf("endProcesses")).toBeLessThan(calls.indexOf("clearFolder"));
    expect(calls.indexOf("clearFolder")).toBeLessThan(calls.indexOf("deleteCredentials"));
    expect(result).toMatchObject({ processes: { before: 3, after: 0 }, folder: { before: true, after: false }, credentials: { before: 2, deleted: 2, after: 0 }, authFailures: { cleared: 4, left: 0 } });
    expect(describeReset(result)).toMatch(/^the reset: 3 of the app's processes running, 0 after/);
  });

  it("refuses before it touches anything, outside CI, when the folder or a credential was there before the run", async () => {
    const { ops, calls, state } = machine({ processes: 0, folder: true, credentials: 1, failures: 1 });
    const result = await reset(ops, { ci: false, first: true });
    expect(result.ok).toBe(false);
    expect(result.refused).toMatch(/data folder/);
    expect(calls.filter((call) => ["endProcesses", "clearFolder", "deleteCredentials", "clearAuthFailures"].includes(call))).toEqual([]);
    expect(state).toEqual({ processes: 0, folder: true, credentials: 1, failures: 1 });
  });

  it("is not ok when anything is left, and says what in counts", async () => {
    for (const fault of ["processes", "folder", "credentials", "failures"] as const) {
      const { ops } = machine({ processes: 1, folder: true, credentials: 1, failures: 1 }, { [fault]: true });
      const result = await reset(ops, { ci: true, first: false });
      expect(result.ok, fault).toBe(false);
    }
  });

  it("reads the folder and the credentials again once the app has ended, and clears what the app wrote as it ended (RV-H-1)", async () => {
    const { ops, state } = machine({ processes: 2, folder: false, credentials: 0, failures: 0 });
    writesAsItEnds(ops, state);
    const result = await reset(ops, { ci: true, first: false });
    expect(state).toEqual({ processes: 0, folder: false, credentials: 0, failures: 0 });
    expect(result).toMatchObject({ ok: true, refused: null, processes: { before: 2, after: 0 }, folder: { before: true, after: false }, credentials: { before: 1, deleted: 1, after: 0 } });
  });

  it("is not ok when what the app wrote as it ended is left (RV-H-1)", async () => {
    for (const fault of ["folder", "credentials"] as const) {
      const { ops, state } = machine({ processes: 1, folder: false, credentials: 0, failures: 0 }, { [fault]: true });
      writesAsItEnds(ops, state);
      const result = await reset(ops, { ci: true, first: false });
      expect(result.ok, fault).toBe(false);
      expect(fault === "folder" ? result.folder : result.credentials, fault).toMatchObject(fault === "folder" ? { before: true, after: true } : { before: 1, deleted: 0, after: 1 });
    }
  });

  it("outside CI, refuses at its first run when the folder or a credential appears as it ends the app, and keeps them (RV-H-1)", async () => {
    // At the first reset the check has started nothing: an app that writes as it is ended is not the check's.
    const { ops, calls, state } = machine({ processes: 1, folder: false, credentials: 0, failures: 1 });
    writesAsItEnds(ops, state);
    const result = await reset(ops, { ci: false, first: true });
    expect(result.ok).toBe(false);
    expect(result.refused).toMatch(/data folder/);
    expect(calls.filter((call) => ["clearFolder", "deleteCredentials", "clearAuthFailures"].includes(call))).toEqual([]);
    expect(state).toEqual({ processes: 0, folder: true, credentials: 1, failures: 1 });
    expect(describeReset(result)).toMatch(/^the reset refused: /);
  });

  it("keeps the throttle's rows inside LM20, which counts them", async () => {
    const { ops, calls } = machine({ processes: 0, folder: false, credentials: 0, failures: 5 });
    const result = await reset(ops, { ci: true, first: false, keepAuthFailures: true });
    expect(result.ok).toBe(true);
    expect(calls).not.toContain("clearAuthFailures");
    expect(result.authFailures).toBeNull();
  });

  it("says counts and booleans only", async () => {
    const { ops } = machine({ processes: 1, folder: true, credentials: 1, failures: 1 });
    const said = describeReset(await reset(ops, { ci: true, first: true }));
    expect(said).not.toMatch(/[\\/]|desktop-session|uniiverse/);
  });
});

describe("a mounted folder, emptied", () => {
  it("removes everything in it, never the folder itself nor a volume's own folders, and never follows a link", () => {
    const root = scratch();
    const mount = join(root, "app.uniiverse.desktop");
    const outside = join(root, "outside");
    mkdirSync(join(mount, "EBWebView", "Default"), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(outside, "kept"), "outside the folder");
    writeFileSync(join(mount, "window-state.json"), "{}");
    writeFileSync(join(mount, "EBWebView", "Default", "Cookies"), "x");
    for (const name of MOUNT_KEEPS) {
      mkdirSync(join(mount, name));
      writeFileSync(join(mount, name, "inside"), "the volume's");
    }
    symlinkSync(outside, join(mount, "link"));
    const emptied = emptyFolder(mount);
    expect(emptied).toEqual({ removed: 3, kept: MOUNT_KEEPS.length, failed: 0 });
    expect(readdirSync(mount).sort()).toEqual([...MOUNT_KEEPS].sort());
    expect(readdirSync(outside)).toEqual(["kept"]);
    for (const name of MOUNT_KEEPS) expect(readdirSync(join(mount, name))).toEqual(["inside"]);
  });

  it("says nothing was there when the folder is missing", () => {
    expect(emptyFolder(join(scratch(), "missing"))).toEqual({ removed: 0, kept: 0, failed: 0 });
  });

  it("keeps the launches' TEMP folder on the volume, given its name, and empties it in turn, never following a link", () => {
    const root = scratch();
    const mount = join(root, "app.uniiverse.desktop");
    const outside = join(root, "outside");
    mkdirSync(join(mount, LAUNCH_TEMP.toUpperCase(), "WebView2", "Crashpad"), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(outside, "kept"), "outside the folder");
    writeFileSync(join(mount, LAUNCH_TEMP.toUpperCase(), "staged.tmp"), "x");
    symlinkSync(outside, join(mount, LAUNCH_TEMP.toUpperCase(), "link"));
    writeFileSync(join(mount, "window-state.json"), "{}");
    for (const name of MOUNT_KEEPS) mkdirSync(join(mount, name));
    const emptied = emptyFolder(mount, { temp: LAUNCH_TEMP });
    expect(emptied).toEqual({ removed: 4, kept: MOUNT_KEEPS.length + 1, failed: 0 });
    expect(readdirSync(mount).sort()).toEqual([...MOUNT_KEEPS, LAUNCH_TEMP.toUpperCase()].sort());
    expect(readdirSync(join(mount, LAUNCH_TEMP.toUpperCase()))).toEqual([]);
    expect(readdirSync(outside)).toEqual(["kept"]);
    // Without its name, the TEMP folder is the app's like anything else in the folder.
    writeFileSync(join(mount, LAUNCH_TEMP.toUpperCase(), "staged.tmp"), "x");
    expect(emptyFolder(mount)).toEqual({ removed: 1, kept: MOUNT_KEEPS.length, failed: 0 });
    expect(readdirSync(mount).sort()).toEqual([...MOUNT_KEEPS].sort());
  });
});

describe("the disk pass", () => {
  const LOCAL = String.raw`C:\Users\runner\AppData\Local`;
  const good = { letter: "Q", mount: String.raw`C:\Users\runner\AppData\Local\app.uniiverse.desktop`, temp: String.raw`Q:\tmp`, second: { letter: null } };

  it("reads the state the setup step leaves: a drive letter, the mounted folder and the launches' TEMP", () => {
    expect(diskPassState(JSON.stringify(good), { localAppData: LOCAL, identifier: "app.uniiverse.desktop" })).toEqual({ letter: "Q", mount: good.mount, temp: good.temp });
  });

  it("refuses a state naming another folder, another drive's TEMP, a system drive, or no state at all", () => {
    const options = { localAppData: LOCAL, identifier: "app.uniiverse.desktop" };
    for (const state of [
      { ...good, mount: String.raw`C:\Users\runner\AppData\Local` },
      { ...good, mount: String.raw`C:\Users\runner\AppData\Local\app.uniiverse.desktop.test` },
      { ...good, temp: String.raw`C:\tmp` },
      { ...good, temp: String.raw`Q:\tmp\..\x` },
      { ...good, letter: "C" },
      { ...good, letter: "QQ" },
      { ...good, letter: 1 },
    ]) {
      expect(() => diskPassState(JSON.stringify(state), options), JSON.stringify(state)).toThrow(/disk pass/);
    }
    expect(() => diskPassState("not json", options)).toThrow(/disk pass/);
    expect(() => diskPassState("null", options)).toThrow(/disk pass/);
  });

  it("reads gate_probe's status line: copy, reason and drive", () => {
    expect(gateReading('{"copy":"disk","reason":null,"drive":null,"volumes":1,"confirmedVolumes":1,"full":true,"modulePath":true}')).toEqual({
      copy: "disk",
      reason: null,
      drive: null,
      volumes: 1,
      confirmedVolumes: 1,
      full: true,
      modulePath: true,
    });
    expect(gateReading('{"copy":"memory","reason":"off","drive":"C","volumes":2,"confirmedVolumes":1,"full":true,"modulePath":true}')).toMatchObject({ copy: "memory", reason: "off", drive: "C" });
    for (const line of ["", "{}", '{"copy":"cloud"}', '{"copy":"disk","reason":"off"}', '{"copy":"memory","reason":null}', "[]"]) {
      expect(gateReading(line), line).toBeNull();
    }
  });

  it("counts the mounted folder as there only when it holds more than the volume's own folders", () => {
    const mount = join(scratch(), "app.uniiverse.desktop");
    mkdirSync(mount);
    expect(folderHolds(mount)).toBe(false);
    for (const name of MOUNT_KEEPS) mkdirSync(join(mount, name.toLowerCase()));
    expect(folderHolds(mount)).toBe(false);
    writeFileSync(join(mount, "window-state.json"), "{}");
    expect(folderHolds(mount)).toBe(true);
    expect(folderHolds(join(scratch(), "missing"))).toBe(false);
  });

  it("counts the launches' TEMP folder, given its name, as there only when it holds something", () => {
    const mount = join(scratch(), "app.uniiverse.desktop");
    mkdirSync(join(mount, LAUNCH_TEMP), { recursive: true });
    for (const name of MOUNT_KEEPS) mkdirSync(join(mount, name));
    expect(folderHolds(mount)).toBe(true);
    expect(folderHolds(mount, { temp: LAUNCH_TEMP })).toBe(false);
    expect(folderHolds(mount, { temp: LAUNCH_TEMP.toUpperCase() })).toBe(false);
    writeFileSync(join(mount, LAUNCH_TEMP, "staged.tmp"), "x");
    expect(folderHolds(mount, { temp: LAUNCH_TEMP })).toBe(true);
  });

  it("names the launches' TEMP folder as the state does: tmp, at the volume's root", () => {
    expect(LAUNCH_TEMP).toBe("tmp");
    const state = diskPassState(JSON.stringify(good), { localAppData: LOCAL, identifier: "app.uniiverse.desktop" });
    expect(state.temp).toBe(`${state.letter}:\\${LAUNCH_TEMP}`);
  });

  const DISK = { copy: "disk", reason: null, drive: null, volumes: 1, confirmedVolumes: 1, full: true, modulePath: true } as const;
  const OFF = { copy: "memory", reason: "off", drive: "C", volumes: 2, confirmedVolumes: 1, full: true, modulePath: true } as const;

  it("passes the copy on disk only when every volume of the app's places is confirmed", () => {
    expect(diskOnVerdict(DISK)).toEqual({ pass: true, detail: expect.stringContaining('copy "disk"') });
    for (const reading of [OFF, { ...DISK, confirmedVolumes: 0 }, { ...DISK, volumes: 0, confirmedVolumes: 0 }, null]) {
      expect(diskOnVerdict(reading).pass, JSON.stringify(reading)).toBe(false);
    }
    expect(describeReading(OFF)).toBe('copy "memory", reason "off" (drive C); 1 of 2 volume(s) confirmed; a full reading: yes; the module\'s path checked: yes');
  });

  it("passes the memory pass only with the access path removed, memory for \"off\", then the path back and disk again", () => {
    const done = { ok: true, note: "" };
    expect(diskOffVerdict({ removed: done, off: OFF, added: done, on: DISK }).pass).toBe(true);
    for (const [what, seen] of [
      ["the removal failed", { removed: { ok: false, note: "Remove-PartitionAccessPath failed" }, off: OFF, added: done, on: DISK }],
      ["still on disk once removed", { removed: done, off: DISK, added: done, on: DISK }],
      ["memory for another reason", { removed: done, off: { ...OFF, reason: "unknown" }, added: done, on: DISK }],
      ["no reading once removed", { removed: done, off: null, added: done, on: DISK }],
      ["the path not added back", { removed: done, off: OFF, added: { ok: false, note: "Add-PartitionAccessPath failed" }, on: DISK }],
      ["memory once added back", { removed: done, off: OFF, added: done, on: OFF }],
    ] as const) {
      expect(diskOffVerdict(seen).pass, what).toBe(false);
    }
  });
});

describe("LM0's /login", () => {
  /** A stand-in web view: the release build's start at /public with no heading (nobody signed in), until /login is opened at its address. */
  const webView = ({ opfs = true, reaches = true, loading = 0 } = {}) => {
    let at: { path: string; heading: string | null } = { path: "/public", heading: null };
    let clock = 0;
    let unreadable = 0;
    const opened: string[] = [];
    return {
      opened,
      page: {
        opfs: async () => opfs,
        open: async (path: string) => {
          opened.push(path);
          unreadable = loading;
          if (reaches) at = { path, heading: "Sign in" };
        },
        // While the new document loads, a script cannot run in it.
        read: async () => {
          if (unreadable > 0) {
            unreadable -= 1;
            throw new Error("javascript error: the document is loading");
          }
          return { ...at };
        },
        sleep: async (ms: number) => {
          clock += ms;
        },
        now: () => clock,
      },
    };
  };

  it("opens /login at its address, since the release build's start goes to /public with nobody signed in, and reads its heading", async () => {
    const { page, opened } = webView();
    expect(await openLogin(page)).toEqual({ path: "/login", heading: "Sign in" });
    expect(opened).toEqual(["/login"]);
  });

  it("reads again while the new document cannot be read yet", async () => {
    const { page, opened } = webView({ loading: 3 });
    expect(await openLogin(page, { within: 10_000, every: 500 })).toEqual({ path: "/login", heading: "Sign in" });
    expect(opened).toEqual(["/login"]);
  });

  it("gives what it read last once its wait is over, when /login never comes", async () => {
    const { page, opened } = webView({ reaches: false });
    expect(await openLogin(page, { within: 2_000, every: 500 })).toEqual({ path: "/public", heading: null });
    expect(opened).toEqual(["/login"]);
  });

  it("is a skip with its reason, and opens nothing, where the web view has no origin-private file system", async () => {
    const { page, opened } = webView({ opfs: false });
    const result = await openLogin(page);
    expect(result).not.toBeNull();
    expect(result && "skip" in result ? result.skip : null).toMatch(/origin-private file system/);
    expect(opened).toEqual([]);
  });
});

describe("LM0", () => {
  const SIGN_IN = { method: "POST", path: "/api/desktop/session", requestHeaders: ["host", "user-agent", "content-type", "content-length"], responseHeaders: ["content-type"], status: 401 };
  const clear = { processes: 0, folder: false, credentials: 0, authFailures: 0 };
  /** A stand-in harness where everything works: the app starts, /login renders, the sign-in is recorded and refused, the reset clears what was made. */
  const harness = (overrides: Partial<LocalContext> = {}, { leaveCredential = false } = {}) => {
    const recorded: Array<typeof SIGN_IN> = [];
    let state = { ...clear };
    let resets = 0;
    const context: LocalContext = {
      // Says it worked whatever it left: LM0 reads the machine itself after each reset.
      reset: async () => {
        state = { ...clear, credentials: leaveCredential && resets > 0 ? state.credentials : 0 };
        resets += 1;
        return { ok: true, refused: null, processes: { before: 0, after: 0 }, folder: { before: false, after: false }, credentials: { before: 0, deleted: 0, after: 0 }, authFailures: { cleared: 0, left: 0 } };
      },
      state: async () => ({ ...state }),
      start: async () => {
        state.processes = 4;
        state.folder = true;
      },
      login: async () => ({ path: "/login", heading: "Sign in" }),
      signInRefused: async () => {
        recorded.push(SIGN_IN);
        return { status: 401, signedIn: false };
      },
      requests: () => recorded,
      plant: async () => {
        state.credentials += 1;
        state.authFailures += 1;
      },
      end: async () => {
        state.processes = 0;
      },
      ...overrides,
    };
    return context;
  };

  it("passes when the app starts on a clean machine, /login renders, the refused sign-in is recorded as it went, and the reset clears what the run made", async () => {
    const verdict = await lm0(harness());
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toMatch(/\/login: the heading "Sign in"/);
    expect(verdict.detail).not.toMatch(/[\\]|member-|password/);
  });

  it("is skipped, with its reason, where /login cannot render (WebKitGTK has no OPFS) and all else passed", async () => {
    const verdict = await lm0(harness({ login: async () => ({ skip: "no OPFS" }) }));
    expect(verdict.status).toBe("skip");
    expect(verdict.detail).toMatch(/no OPFS/);
  });

  it("fails on anything else: another page, an unrecorded or ill-formed sign-in, a sign-in that stored something, a machine not clean, a reset that leaves something", async () => {
    const failing: Array<[string, Partial<LocalContext>]> = [
      ["a refused reset", { reset: async () => ({ ok: false, refused: "the app's data folder was there", processes: null, folder: null, credentials: null, authFailures: null }) }],
      ["another page", { login: async () => ({ path: "/public", heading: null }) }],
      ["no page", { login: async () => null }],
      ["nothing recorded", { signInRefused: async () => ({ status: 401, signedIn: false }) }],
      ["a signed-in answer", { signInRefused: async () => ({ status: 200, signedIn: true }) }],
    ];
    for (const [what, override] of failing) {
      expect((await lm0(harness(override))).status, what).toBe("fail");
    }
    // A sign-in recorded with an Authorization or a Cookie header, or without the User-Agent.
    for (const headers of [
      ["user-agent", "authorization"],
      ["user-agent", "cookie"],
      ["content-type"],
    ]) {
      const recorded: unknown[] = [];
      const context = harness();
      context.signInRefused = async () => {
        recorded.push({ ...SIGN_IN, requestHeaders: headers });
        return { status: 401, signedIn: false };
      };
      context.requests = () => recorded as never;
      expect((await lm0(context)).status, headers.join(",")).toBe("fail");
    }
    // A reset that says it worked and left the planted credential.
    const leaky = harness({}, { leaveCredential: true });
    expect((await lm0(leaky)).status).toBe("fail");
  });
});

describe("LM19 (F1, 8o): the web view runs only on the folder the app chose", () => {
  const SIGN_IN = { method: "POST", path: "/api/desktop/session", requestHeaders: ["host", "user-agent", "content-type", "content-length"], responseHeaders: ["content-type"], status: 200 };
  const done = { ok: true, refused: null, processes: { before: 0, after: 0 }, folder: { before: false, after: false }, credentials: { before: 0, deleted: 0, after: 0 }, authFailures: { cleared: 0, left: 0 } };
  /** A stand-in harness where everything works: the launch elsewhere is refused its sign-in, sending nothing; the attached launch runs on its own folder, and its sign-in goes through. */
  const harness = (overrides: Partial<Lm19Context> = {}) => {
    const recorded: Array<typeof SIGN_IN> = [];
    let where: "none" | "elsewhere" | "own" = "none";
    const context: Lm19Context = {
      reset: async () => {
        where = "none";
        return done;
      },
      startElsewhere: async () => {
        where = "elsewhere";
        return { attached: true, why: null };
      },
      start: async () => {
        where = "own";
      },
      ownFolder: () => where === "own",
      signIn: async () => {
        if (where !== "own") return { status: null, kind: "dataFolder" };
        recorded.push(SIGN_IN);
        return { status: 200, kind: null };
      },
      requests: () => recorded,
      end: async () => {
        where = "none";
      },
      ...overrides,
    };
    return context;
  };

  it("passes when the launch elsewhere answers dataFolder and sends nothing, and the attached launch runs on its own folder and signs in", async () => {
    const verdict = await lm19(harness());
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toMatch(/dataFolder/);
    expect(verdict.detail).not.toMatch(/[\\]|member-|password|[A-Za-z]:\//);
  });

  it("fails on anything else: a refused reset, a launch elsewhere not attached, its sign-in answered or sent, the attached launch elsewhere or its sign-in refused, sent twice or not at all", async () => {
    const recordedOnce = (status: number | null, kind: string | null) => {
      const recorded: unknown[] = [];
      return {
        signIn: async () => {
          recorded.push(SIGN_IN);
          return { status, kind };
        },
        requests: () => recorded as never,
      };
    };
    const failing: Array<[string, Partial<Lm19Context>]> = [
      ["a refused reset", { reset: async () => ({ ...done, ok: false, refused: "the app's data folder was there" }) }],
      ["not attached elsewhere", { startElsewhere: async () => ({ attached: false, why: "no DevTools port" }) }],
      ["a sign-in elsewhere that went through", recordedOnce(200, null)],
      ["a sign-in that sent its request and was refused", recordedOnce(null, "dataFolder")],
      ["another refusal elsewhere", { signIn: async () => ({ status: null, kind: "credentialStore" }) }],
      ["the attached launch elsewhere", { ownFolder: () => false }],
      ["an attached launch's sign-in refused", { signIn: async () => ({ status: null, kind: "dataFolder" }), requests: () => [] }],
    ];
    for (const [what, override] of failing) {
      expect((await lm19(harness(override))).status, what).toBe("fail");
    }
    // The attached launch's sign-in, recorded twice or not at all.
    for (const times of [0, 2]) {
      const recorded: unknown[] = [];
      let own = false;
      const context = harness({
        start: async () => {
          own = true;
        },
        ownFolder: () => own,
        signIn: async () => {
          if (!own) return { status: null, kind: "dataFolder" };
          for (let i = 0; i < times; i += 1) recorded.push(SIGN_IN);
          return { status: 200, kind: null };
        },
        requests: () => recorded as never,
      });
      expect((await lm19(context)).status, `${times} requests`).toBe("fail");
    }
  });

  it("reads the attached launch's own folder from its sign-in reaching the server, whatever the server answers (the phase branch has no sign-in route before 8g: 404); a sign-in with no answer fails", async () => {
    const attachedAnswering = (answer: { status: number | null; kind: string | null }) => {
      const recorded: unknown[] = [];
      let own = false;
      return harness({
        start: async () => {
          own = true;
        },
        ownFolder: () => own,
        signIn: async () => {
          if (!own) return { status: null, kind: "dataFolder" };
          recorded.push(SIGN_IN);
          return answer;
        },
        requests: () => recorded as never,
      });
    };
    for (const status of [404, 401, 200]) {
      const verdict = await lm19(attachedAnswering({ status, kind: null }));
      expect(verdict.status, `${status}: ${verdict.detail}`).toBe("pass");
      expect(verdict.detail).toContain(`its sign-in answered ${status}, with 1 sign-in request(s) recorded`);
    }
    for (const answer of [
      { status: null, kind: null },
      { status: null, kind: "network" },
    ]) {
      expect((await lm19(attachedAnswering(answer))).status, JSON.stringify(answer)).toBe("fail");
    }
  });

  it("runs in step A, after LM0 and the disk pass's first check, and native-check.mjs decides it on Windows and skips it elsewhere with its reason", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    expect(LOCAL_CHECKS.lm19!.step).toBe("A");
    expect(LOCAL_CHECKS.lm19!.name).toMatch(/^LM19 \(F1\): /);
    expect(localChecksOf("A")).toEqual([LOCAL_CHECKS.lm0!.name, LOCAL_CHECKS.diskOn!.name, LOCAL_CHECKS.lm19!.name]);
    expect(nativeCheck).toMatch(/if \(!windows\) skip\(LOCAL_CHECKS\.lm19\.name, /);
    expect(nativeCheck).toContain("decide(LOCAL_CHECKS.lm19.name, await lm19(lm19Context));");
    expect(nativeCheck.indexOf("LOCAL_CHECKS.lm19.name")).toBeGreaterThan(nativeCheck.indexOf("record(LOCAL_CHECKS.diskOn.name, "));
  });

  it("launches elsewhere with WEBVIEW2_USER_DATA_FOLDER over the attach start's environment, and finds its DevTools port under that folder's EBWebView", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    const start = nativeCheck.slice(nativeCheck.indexOf("startElsewhere: async () => {"), nativeCheck.indexOf("\n    },\n", nativeCheck.indexOf("startElsewhere: async () => {")));
    expect(start).toContain('withVariable(attachEnvironment(process.env, refusingProxy), "WEBVIEW2_USER_DATA_FOLDER", elsewhere)');
    expect(start).toContain("waitForPort({ where: () => ({ folder: join(elsewhere, BROWSER_FOLDER), from: \"top-level\" }), previous: null, gone: () => child.exitCode !== null })");
    expect(start).toContain('wd("POST", "/session", attachCapabilities(found.port), ATTACH_WITHIN)');
  });
});

describe("LM0's harness in native-check.mjs", () => {
  it("signs in with an attempt id, as 8k's sign_in takes, and reads signed in from the record's state", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    const harness = nativeCheck.slice(nativeCheck.indexOf("signInRefused: async () => {"), nativeCheck.indexOf("requests: () => local.requests(),"));
    expect(harness).toMatch(/invoke\("sign_in", \{ attempt: randomUUID\(\), username: members\.normal\.username, password: /);
    expect(harness).toContain('after.value.state === "live"');
    expect(harness).not.toContain("signedIn ?? null");
  });
});
