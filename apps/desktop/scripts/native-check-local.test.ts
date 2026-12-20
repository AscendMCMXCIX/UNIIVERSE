import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COPY_NAME, SEAL_NAME } from "../src/platform/copy-files";
import { hideOpfs } from "../src/platform/opfs-guard";
import { ACTION_LABELS, sessionScreen } from "../src/platform/session-screens";
import { explainLoginFailure } from "@/domain/login-messages";
import { parseBranding } from "@/domain/branding";
import { tooManyAttempts } from "@/server/auth/sign-in";
import { DEFAULT_INSTALLATION_NAME } from "../build/installation-name";
import { SIGN_IN_MESSAGES } from "../src/platform/sign-in";
import type { RecordedRequest } from "./local-server.mjs";
import * as nodeFs from "node:fs";
import { newMarker, scanForMarkers, tokenFormsInText, type TokenScan } from "./native-check-scan.mjs";
import {
  APP_PAGE,
  BACK_WITHIN,
  BRAND_NAME,
  END_CHECK_SETTLE,
  END_CHECK_WITHIN,
  GENERIC_REFUSAL,
  INSTALLATION_NAME,
  LOGIN_ALERT,
  LOGIN_SUBMIT,
  PAGE_PLACES,
  PAGE_TOKENS,
  SUBMIT_IDLE,
  THROTTLE_AFTER,
  THROTTLE_MESSAGE,
  THROTTLE_WINDOW_MINUTES,
  TOKEN_SCAN_WITHIN,
  atSignIn,
  describeAlert,
  describePage,
  lm1,
  lm12,
  lm12Verdict,
  lm1Verdict,
  lm2,
  lm20,
  lm20Verdict,
  lm2Verdict,
  lm3,
  lm3Verdict,
  lm4,
  lm4Verdict,
  lm5,
  lm5Verdict,
  lm9,
  lm9Verdict,
  pageOpened,
  throttleMinutes,
  type Lm12Seen,
  type Lm1Seen,
  type Lm20Seen,
  type Lm2Seen,
  type Lm3Seen,
  type Lm4Seen,
  type Lm9Seen,
  type PageSeen,
  type Refusal,
  type ResetResult,
  type SignInContext,
  CONNECTION_MESSAGE,
  COPY_DIRECTORY,
  COPY_READ,
  COPY_SEAL,
  COPY_WITHIN,
  CUT_EXIT_CODE,
  CUT_STEPS,
  CUT_VARIABLE,
  LAUNCH_TEMP,
  LOCAL_CHECKS,
  LOCAL_STEPS,
  MOUNT_KEEPS,
  READ_ONLY_MESSAGE,
  NOTICE_CONTINUE,
  NOTICE_SCREEN,
  SERVER_MODES,
  SESSION_PATHS,
  SETUP_BUTTONS,
  SHOWN_WITHIN,
  VOLUME_SYSTEM_FOLDER,
  appFolderPlace,
  appOpened,
  copyEntries,
  copyModeOf,
  copyOnDiskFor,
  cutEnvironment,
  dataFolderProblem,
  describeCopy,
  describeOutcome,
  describeReset,
  describeReading,
  diskOffVerdict,
  diskOnVerdict,
  diskPassState,
  emptyFolder,
  folderHolds,
  gateReading,
  interruptedOutcome,
  interruptedPoint,
  lm0,
  lm10,
  lm11,
  lm13,
  lm14,
  lm15,
  lm16,
  lm17,
  lm18,
  lm19,
  lm21,
  lm21b,
  lm21c,
  lm22,
  lm6,
  lm7,
  lm8,
  localChecksOf,
  localStep,
  noCopy,
  openLogin,
  namesHost,
  namesIdentifier,
  processesNaming,
  reset,
  resetRefusal,
  sameCopy,
  sealedFor,
  serverMode,
  signedInOf,
  throughNotice,
  webState,
  type CertificationContext,
  type CheckMember,
  type CopyEntries,
  type CopyEntriesRoot,
  type CopyOnDisk,
  type IdentityContext,
  type Lm19Context,
  type LocalContext,
  type ResetOperations,
  type RestartSeen,
  type SessionContext,
  type StartOutcome,
  type WebState,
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

  it("gives each step its own checks, LM0 and 8v's LM6, LM7, LM8, LM10, LM11 and LM18 in step A", () => {
    expect(LOCAL_CHECKS.lm0!.step).toBe("A");
    expect(LOCAL_CHECKS.lm0!.name).toMatch(/^LM0: /);
    for (const id of ["lm6", "lm7", "lm8", "lm10", "lm11", "lm18"]) {
      expect(LOCAL_CHECKS[id]!.step, id).toBe("A");
      expect(LOCAL_CHECKS[id]!.name, id).toMatch(new RegExp(`^${id.toUpperCase()}: `));
    }
    // The status's copy (8o) tells a Disk start from a Memory start: each row's part about the copy on disk is named as a
    // Disk start's, and checked there (the disk pass, K18); none is left to 8ab, which these rows need nothing of.
    for (const id of ["lm7", "lm8", "lm10", "lm11", "lm18"]) {
      expect(LOCAL_CHECKS[id]!.name, id).toMatch(/in a Disk start/);
      expect(LOCAL_CHECKS[id]!.name, id).not.toMatch(/8ab/);
    }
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

/*
  The app's folder as the scans after the exit read it (LM16, LM17, LM21, LM21b; LM4's token scan).
  In the disk pass it is the root of the BitLocker volume mounted there, which holds the volume's
  own System Volume Information: Windows' access list for it lets SYSTEM alone in, so the scan's
  every read of it is refused (EPERM), however long it waits, and RV-X-A7's rule failed the four
  checks on it in run 50601239016. The app, which runs as the signed-in account, can neither write
  nor read that folder. The scans leave it out, as LM25's scan of the VHDX leaves it out, and read
  everything else in the folder.
*/
describe("the app's folder as the scans after the exit read it", () => {
  /** A volume's root as the disk pass mounts it at the app's folder: its own folders, the launches' TEMP and the app's web folder. */
  const volume = () => {
    const mount = join(scratch(), "app.uniiverse.desktop");
    mkdirSync(join(mount, VOLUME_SYSTEM_FOLDER), { recursive: true });
    writeFileSync(join(mount, VOLUME_SYSTEM_FOLDER, "tracking.log"), "the volume's");
    mkdirSync(join(mount, "$RECYCLE.BIN"));
    mkdirSync(join(mount, LAUNCH_TEMP));
    writeFileSync(join(mount, LAUNCH_TEMP, "staged.tmp"), "x");
    mkdirSync(join(mount, "web", "a"), { recursive: true });
    writeFileSync(join(mount, "web", "a", "Cookies"), "x");
    return mount;
  };
  /** Node's file system, on which listing the volume's own folder is refused as Windows refuses it to every account but SYSTEM (EPERM). */
  const refusingSystemFolder = (mount: string) => ({
    ...nodeFs,
    readdirSync: ((path: nodeFs.PathLike, options?: unknown) => {
      if (String(path) === join(mount, VOLUME_SYSTEM_FOLDER)) throw Object.assign(new Error("refused"), { code: "EPERM" });
      return nodeFs.readdirSync(path, options as never);
    }) as typeof nodeFs.readdirSync,
  });

  it("in the disk pass, leaves out the volume's own SYSTEM-only folder, and reads everything else, the recycle bin and the launches' TEMP included", () => {
    const mount = volume();
    const marker = { name: "username", text: newMarker("user") };
    writeFileSync(join(mount, "$RECYCLE.BIN", "R1.tmp"), marker.text);
    const place = appFolderPlace(mount, { mounted: true });
    expect(place.place).toBe("the app's folder");
    expect(place.path).toBe(mount);
    const scan = scanForMarkers([place], [marker], { fs: refusingSystemFolder(mount) });
    expect(scan).toMatchObject({ files: 3, unreadable: 0, codes: {}, unfinished: false, holding: 1 });
    expect(scan.byMarker.username).toBe(1);
    // Nothing of the volume's own folder is read, even where it could be.
    expect(scanForMarkers([place], [marker]).files).toBe(3);
  });

  it("off the disk pass, leaves nothing out, so anything there that cannot be read still counts", () => {
    const mount = volume();
    const marker = { name: "username", text: newMarker("user") };
    const place = appFolderPlace(mount, { mounted: false });
    expect(place).toEqual({ place: "the app's folder", path: mount });
    expect(scanForMarkers([place], [marker], { fs: refusingSystemFolder(mount) })).toMatchObject({ files: 2, unreadable: 1, codes: { EPERM: 1 } });
    expect(scanForMarkers([place], [marker]).files).toBe(3);
  });

  it("is one of the folders the reset keeps, and the one LM25's scan of the VHDX leaves out", () => {
    expect(MOUNT_KEEPS).toContain(VOLUME_SYSTEM_FOLDER);
    expect(VOLUME_SYSTEM_FOLDER).toBe("System Volume Information");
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

describe("LM0's reading of the shell's status", () => {
  it("reads whether the app is signed in from phase 8's status, its state (8k): never from phase 7's signedIn, which it no longer gives", () => {
    expect(signedInOf({ state: "live", userId: "00000000-0000-4000-8000-0000000000a1", server: "http://127.0.0.1:3000", updates: false })).toBe(true);
    expect(signedInOf({ state: "none", server: "http://127.0.0.1:3000", updates: false })).toBe(false);
    expect(signedInOf({ state: "ended", userId: "00000000-0000-4000-8000-0000000000a1", endedAt: 1, server: "http://127.0.0.1:3000", updates: false })).toBe(false);
    expect(signedInOf({ state: "newer", server: "http://127.0.0.1:3000", updates: false })).toBe(false);
    // Phase 7's shape, or nothing readable: unknown, which LM0 fails.
    expect(signedInOf({ signedIn: false })).toBe(null);
    expect(signedInOf(null)).toBe(null);
  });
});

describe("LM0", () => {
  const SIGN_IN = { method: "POST", path: "/api/desktop/session", requestHeaders: ["host", "user-agent", "content-type", "content-length"], responseHeaders: ["content-type"], status: 401, desktopAgent: true, tokenInTarget: false };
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
  const SIGN_IN = { method: "POST", path: "/api/desktop/session", requestHeaders: ["host", "user-agent", "content-type", "content-length"], responseHeaders: ["content-type"], status: 200, desktopAgent: true, tokenInTarget: false };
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

  it("runs last in step A, after LM0, the disk pass's first check and 8v's and 8w's rows (8w's table), and native-check.mjs decides it on Windows and skips it elsewhere with its reason", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    expect(LOCAL_CHECKS.lm19!.step).toBe("A");
    expect(LOCAL_CHECKS.lm19!.name).toMatch(/^LM19 \(F1\): /);
    expect(localChecksOf("A")).toEqual(["lm0", "diskOn", "lm1", "lm2", "lm3", "lm4", "lm5", "lm6", "lm7", "lm8", "lm9", "lm10", "lm11", "lm12", "lm18", "lm19"].map((id) => LOCAL_CHECKS[id]!.name));
    expect(nativeCheck).toMatch(/if \(!windows\) skip\(LOCAL_CHECKS\.lm19\.name, /);
    expect(nativeCheck).toContain('else await run("lm19", async () => decide(LOCAL_CHECKS.lm19.name, await lm19(lm19Context)));');
    expect(nativeCheck.indexOf("LOCAL_CHECKS.lm19.name")).toBeGreaterThan(nativeCheck.indexOf("decide(LOCAL_CHECKS.lm18.name, await lm18(sessionContext))"));
    expect(nativeCheck.indexOf("decide(LOCAL_CHECKS.lm18.name, await lm18(sessionContext))")).toBeGreaterThan(nativeCheck.indexOf("record(LOCAL_CHECKS.diskOn.name, "));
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
    // The record's state, read through signedInOf: only a live record is signed in, and phase 7's signedIn is never read ("LM0's reading of the shell's status" above).
    expect(harness).toContain("signedIn: after.ok && after.value ? signedInOf(after.value) : null");
    expect(signedInOf({ state: "live" })).toBe(true);
    expect(signedInOf({ state: "ended" })).toBe(false);
    expect(signedInOf({ signedIn: true })).toBe(null);
    expect(harness).not.toContain("signedIn ?? null");
  });
});

/*
  8p's identity checks (LM13-LM17, LM21-LM21c) against a stand-in for the shell: a small model of
  local-protection.md §3.2-3.5 as 8p builds it (the start's rows, the sign-out, the commit's switch,
  end_account, the restart, the pending end and the sweep), the server's answers (a deactivation's
  account-ended, a revocation's signed-out) and the places a marker can be. Each check passes against
  the model and fails when the model breaks the rule the check is there for.
*/
interface Faults {
  /** The app does not come back after an identity change. */
  noRestart?: boolean;
  /** The account menu's Sign out does nothing: no sign-out, no restart (a page whose form posts nowhere). */
  menuIgnored?: boolean;
  /** The restarted process never removes the old folder. */
  noSweep?: boolean;
  /** The pending end is never sent. */
  noEnd?: boolean;
  /** The notice never shows. */
  noNotice?: boolean;
  /** A form's username is kept as an autofill row (autofill on: the calibration). */
  autofill?: boolean;
  /** An interrupted sign-out clears the owner in place, keeping the folder (a mix). */
  mix?: boolean;
  /** A marker is left outside the member's folder. */
  leaveMarker?: boolean;
  /** The username is left outside the member's folder (a file the sign-out does not remove). */
  leaveUsername?: boolean;
  /** An ended account keeps its credential. */
  keepCredential?: boolean;
  /** Reactivated, the account's end check still deletes (LM21c's rule broken). */
  deleteWhenSignedOut?: boolean;
  /** A start that finds a folder with no owner beside a record keeps the record (row 7 broken: RV-F2-1's mutant). */
  row7KeepsRecord?: boolean;
  /** The build has no cut switch: a sign-out in a launch with it runs to its end, and the app restarts. */
  noCut?: boolean;
  /** A file the last scan, after every process of the app exited, could not read (RV-X-A7): it may hold a marker. */
  unreadableAfterExit?: boolean;
  /** The last scan, after every process of the app exited, stopped at its deadline (RV-X-A7). */
  unfinishedAfterExit?: boolean;
}

function identityWorld(faults: Faults = {}) {
  let ids = 0;
  const fresh = () => (ids += 1).toString(16).padStart(16, "0");
  const tag = (who: string) => `tag-${who}`;
  const w = {
    web: null as WebState | null,
    folders: new Set<string>(),
    shown: new Set<string>(),
    record: null as { who: string; live: boolean } | null,
    kept: false,
    pending: [] as string[],
    rows: new Map<string, number>(),
    deactivated: new Set<string>(),
    revoked: new Set<string>(),
    serverUp: true,
    requests: [] as RecordedRequest[],
    markers: new Map<string, string>(),
    /** The folders holding a copy of the team's data, made at the notice's Continue: its roster holds every member's display name, which is a synthetic member's username (local-server.mjs). */
    copies: new Set<string>(),
    autofill: new Map<string, number>(),
    running: false,
    page: { path: null as string | null, screen: null as string | null },
    /** The cut switch the running process was launched with. */
    cut: null as string | null,
  };
  const send = (method: string, path: string, bearer: boolean, status: number | null) =>
    w.requests.push({ method, path, requestHeaders: bearer ? ["authorization", "user-agent"] : ["user-agent"], responseHeaders: [], status, desktopAgent: true, tokenInTarget: false });
  const newFolder = (notice: string | null = null) => {
    const id = fresh();
    w.web = { folder: id, owner: null, notice };
    w.folders.add(id);
  };
  const restarted = (): RestartSeen => (faults.noRestart ? { process: false, exited: true, ms: 15_000 } : { process: true, exited: true, ms: 150 });
  /** The start; whether it restarts (an account ended at its early or end check). */
  const boot = (): boolean => {
    w.running = true;
    if (w.web === null) newFolder();
    const web = w.web!;
    if (web.owner === null && w.record) {
      if (!faults.row7KeepsRecord) {
        w.pending.push(w.record.who);
        w.record = null;
        w.kept = false;
      }
    } else if (web.owner !== null && w.record && web.owner === tag(w.record.who)) {
      const who = w.record.who;
      if (w.deactivated.has(who) || (faults.deleteWhenSignedOut && w.revoked.has(who))) {
        send("GET", "/api/desktop/session", true, 401);
        newFolder("accountEnded");
        w.record = null;
        w.kept = !!faults.keepCredential;
        return true;
      }
      if ((w.rows.get(who) ?? 0) === 0) {
        send("GET", "/api/desktop/session", true, 401);
        w.record.live = false;
      } else send("GET", "/api/desktop/session", true, 200);
    } else if (web.owner !== null && !w.record) newFolder();
    if (!faults.noSweep) for (const folder of [...w.folders]) if (folder !== w.web!.folder) w.folders.delete(folder);
    if (w.pending.length && !faults.noEnd) {
      if (w.serverUp) for (const who of w.pending.splice(0)) {
        send("POST", "/api/desktop/session/end", true, 200);
        w.rows.set(who, 0);
      }
      else send("POST", "/api/desktop/session/end", true, null);
    }
    w.page = !w.record && w.web!.notice === "accountEnded" ? { path: "/", screen: "accountEnded" } : !w.record ? { path: "/login", screen: null } : { path: "/", screen: null };
    return false;
  };
  /** An identity change's restart: the new process's start (a second restart if it ends an account). */
  const restart = (): RestartSeen => {
    w.running = false;
    if (faults.noRestart) return restarted();
    while (boot()) w.running = false;
    return restarted();
  };
  // A live record runs only in its member's folder (LP1): elsewhere the status is blocked.
  const status = () => ({
    state: w.record ? (!w.record.live ? "ended" : w.web?.owner === tag(w.record.who) ? "live" : "blocked") : "none",
    member: w.record?.who ?? null,
    notice: !w.record && w.web?.notice ? w.web.notice : null,
  });
  const ok = { ok: true, refused: null, processes: { before: 0, after: 0 }, folder: { before: false, after: false }, credentials: { before: 0, deleted: 0, after: 0 }, authFailures: { cleared: 0, left: 0 } };
  const context: IdentityContext = {
    reset: async () => {
      Object.assign(w, { web: null, record: null, kept: false, pending: [], running: false, cut: null });
      w.folders.clear();
      return ok;
    },
    launch: async ({ keep = false, restarts = false, cut = null } = {}) => {
      if (!keep) {
        w.web = null;
        w.folders.clear();
      }
      w.cut = cut;
      const again = boot();
      if (restarts) return { attached: false, why: null, restart: again ? restart() : { process: false, exited: false, ms: 15_000 } };
      return { attached: true, why: null };
    },
    attach: async () => ({ attached: w.running, why: w.running ? null : "the app does not run" }),
    signIn: async (who, { form = true } = {}) => {
      if (!w.serverUp) return { status: null, kind: "unreachable", restarting: false, restart: null };
      send("POST", "/api/desktop/session", false, 200);
      w.rows.set(who, (w.rows.get(who) ?? 0) + 1);
      if (form && faults.autofill) w.autofill.set(w.web!.folder, (w.autofill.get(w.web!.folder) ?? 0) + 1);
      if (w.web!.owner === null || w.web!.owner === tag(who)) {
        w.web = { ...w.web!, owner: tag(who), notice: null };
        w.record = { who, live: true };
        w.kept = true;
        return { status: 200, kind: null, restarting: false, restart: null };
      }
      w.web = { folder: fresh(), owner: tag(who), notice: null };
      w.folders.add(w.web.folder);
      w.record = { who, live: true };
      w.kept = true;
      return { status: 200, kind: null, restarting: true, restart: restart() };
    },
    notice: async () => {
      const folder = w.web!.folder;
      if (faults.noNotice || w.shown.has(folder) || !w.record) return { shown: false, screen: null };
      w.shown.add(folder);
      w.copies.add(folder);
      return { shown: true, screen: null };
    },
    status: async () => status(),
    until: async (state) => status().state === state,
    signOut: async () => {
      newFolder();
      if (w.record) w.pending.push(w.record.who);
      w.record = null;
      w.kept = false;
      return { restarting: true, problem: null, restart: restart() };
    },
    // The account menu's Sign out (8u): the page's sign-out form, which the page signs out through native; the restart follows.
    menuSignOut: async () => {
      if (faults.menuIgnored) return { problem: null, restart: { process: false, exited: false, ms: 15_000 } };
      newFolder();
      if (w.record) w.pending.push(w.record.who);
      w.record = null;
      w.kept = false;
      return { problem: null, restart: restart() };
    },
    // An interruption from outside lands before the sign-out's native work (under 50 ms), or after all of it; from 200 ms
    // the restart has come too, and its new process's start ran before the interruption ended it.
    interruptSignOut: async (_how, after) => {
      let restarted = false;
      if (after >= 50) {
        if (faults.mix) w.web = { ...w.web!, owner: null };
        else newFolder();
        if (w.record) w.pending.push(w.record.who);
        w.record = null;
        w.kept = false;
        if (after >= 200 && !faults.noRestart) {
          restart();
          restarted = true;
        }
      }
      w.running = false;
      return { restarted };
    },
    // The sign-out's steps in their order up to the switch's (the state, the record, the pictures), then the switch's
    // exit; a build without the switch runs them all and restarts.
    cutSignOut: async () => {
      const cut = faults.noCut ? null : w.cut;
      if (faults.mix) w.web = { ...w.web!, owner: null };
      else newFolder();
      if (cut !== "state") {
        if (w.record) w.pending.push(w.record.who);
        w.record = null;
        w.kept = false;
      }
      if (cut === null) restart();
      w.running = false;
      return { exited: true, code: cut === null ? 0 : CUT_EXIT_CODE, ms: cut === null ? 250 : 40 };
    },
    page: async () => ({ ...w.page }),
    press: async () => {
      if (w.page.screen === "accountEnded") w.page = { path: "/login", screen: null };
      return { ...w.page };
    },
    web: () => (w.web ? { ...w.web } : null),
    tag,
    folderGone: async (folder) => ({ gone: !w.folders.has(folder), ms: 20 }),
    credentials: async () => ({ main: w.kept, pending: w.pending.length > 0 }),
    pendingGone: async () => w.pending.length === 0,
    pictures: async () => ({ private: 0, trash: 0 }),
    rows: async (who) => w.rows.get(who) ?? 0,
    deleteRows: async (who) => {
      const rows = w.rows.get(who) ?? 0;
      w.rows.set(who, 0);
      return rows;
    },
    call: async () => {
      if (w.record?.live && (w.rows.get(w.record.who) ?? 0) === 0) {
        w.record.live = false;
        return { status: 401 };
      }
      return { status: 200 };
    },
    mark: () => w.requests.length,
    told: async (mark) => w.requests.slice(mark).some((r) => r.method === "POST" && r.path === "/api/desktop/session/end" && r.requestHeaders.includes("authorization") && r.status !== null),
    refreshes: (mark) => w.requests.slice(mark).filter((r) => r.method === "GET" && r.path === "/api/desktop/session" && r.requestHeaders.includes("authorization")).map((r) => r.status ?? 0),
    writeMarkers: async (who) => {
      w.markers.set(who, w.web!.folder);
      return { written: 4, of: 4 };
    },
    markersIn: async (who, folder, { username = false } = {}) => {
      const at = w.markers.get(who);
      const held = at !== undefined && w.folders.has(at) && (folder === null || folder === at);
      let found = held ? 4 : folder === null && faults.leaveMarker ? 1 : 0;
      if (folder === null && username && ([...w.copies].some((copy) => w.folders.has(copy)) || faults.leaveUsername)) found += 1;
      const unreadable = folder === null && faults.unreadableAfterExit ? 1 : 0;
      const unfinished = folder === null && faults.unfinishedAfterExit === true;
      return { found, unreadable, unfinished, said: `${found} found${unreadable ? `; ${unreadable} could not be read (EPERM ${unreadable})` : ""}${unfinished ? "; the scan stopped at its deadline, unfinished" : ""}` };
    },
    webData: async (_who, folder) => {
      const read = folder === null ? [...w.folders] : w.folders.has(folder) ? [folder] : [];
      return { read: read.length * 2, autofill: read.reduce((sum, each) => sum + (w.autofill.get(each) ?? 0), 0), logins: 0 };
    },
    admin: async (action, who) => {
      if (action === "deactivate") {
        w.deactivated.add(who);
        w.rows.set(who, 0);
      } else if (action === "reactivate") w.deactivated.delete(who);
      else {
        w.revoked.add(who);
        w.rows.set(who, 0);
      }
      return true;
    },
    server: async (up) => {
      w.serverUp = up;
    },
    close: async () => {
      w.running = false;
    },
    end: async () => {
      w.running = false;
    },
  };
  return { context, w };
}

describe("8p's identity checks (LM13-LM17, LM21-LM21c), against a model of the shell", () => {
  const checks = { lm13, lm14, lm15: (context: IdentityContext) => lm15(context, { random: () => 0.5 }), lm16, lm17, lm21, lm21b, lm21c };

  it("each passes when the shell does what 8p builds", async () => {
    for (const [name, check] of Object.entries(checks)) {
      const verdict = await check(identityWorld().context);
      expect(verdict.status, `${name}: ${verdict.detail}`).toBe("pass");
    }
  });

  it("each fails when the app does not come back after the change", async () => {
    for (const name of ["lm13", "lm14", "lm16", "lm17", "lm21", "lm21b"] as const) {
      expect((await checks[name](identityWorld({ noRestart: true }).context)).status, name).toBe("fail");
    }
  });

  it("each that waits for the old folder fails when the restarted app keeps it", async () => {
    for (const name of ["lm13", "lm15", "lm16", "lm17", "lm21", "lm21b"] as const) {
      expect((await checks[name](identityWorld({ noSweep: true }).context)).status, name).toBe("fail");
    }
  });

  it("LM13 signs out through the account menu's Sign out (8u), not the page's invoke, and keeps F's checks of what follows", async () => {
    const { context, w } = identityWorld();
    const invoked: string[] = [];
    const verdict = await lm13({
      ...context,
      signOut: async () => {
        invoked.push("signOut");
        return context.signOut();
      },
    });
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(invoked).toEqual([]);
    expect(verdict.detail).toContain("the account menu's Sign out: a new process after 150 ms, the old one exited");
    expect(verdict.detail).toContain("the new process: its page at /login");
    expect(verdict.detail).toContain("the recording shows POST /api/desktop/session/end with a bearer");
    expect(w.pending).toEqual([]);
    // A menu whose Sign out does nothing: no restart, so LM13 fails, and says so.
    const ignored = await lm13(identityWorld({ menuIgnored: true }).context);
    expect(ignored.status).toBe("fail");
    expect(ignored.detail).toMatch(/the account menu's Sign out: no new process within 15 s/);
    // A menu that could not be used (no trigger, no Sign out): its problem, and the check goes no further.
    const { context: broken } = identityWorld();
    const unused = await lm13({ ...broken, menuSignOut: async () => ({ problem: "no account menu trigger shows", restart: null }) });
    expect(unused.status).toBe("fail");
    expect(unused.detail).toMatch(/^stopped: the account menu's Sign out could not be used: no account menu trigger shows/);
  });

  it("LM13's name says the account menu, and keeps F's checks of what follows the sign-out", () => {
    expect(LOCAL_CHECKS.lm13!.name).toMatch(/^LM13 \(F3, R9, R10, N7, L11\): a sign-out through the account menu's Sign out \(8u\)/);
    for (const part of ["a new process within 15 s, on /login", "no owner and a new folder id", "the old folder gone within 60 s", "the main credential absent", "the pending entry absent and the row gone", "the picture folders and trash empty"]) {
      expect(LOCAL_CHECKS.lm13!.name).toContain(part);
    }
  });

  it("LM13 and LM14 fail when the pending end is never sent: the entry and the row stay", async () => {
    expect((await lm13(identityWorld({ noEnd: true }).context)).status).toBe("fail");
    expect((await lm14(identityWorld({ noEnd: true }).context)).status).toBe("fail");
  });

  it("LM15 fails on a mix: an interruption that leaves the folder without its owner", async () => {
    const verdict = await lm15(identityWorld({ mix: true }).context, { random: () => 0.9 });
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toMatch(/10 a mix/);
    // An interruption before the state is written: signed in, in the same folder, every time.
    const early = await lm15(identityWorld().context, { random: () => 0 });
    expect(early.status, early.detail).toBe("pass");
    expect(early.detail).toMatch(/10 signed in, in the same folder/);
  });

  it("LM15 fails when a start's row 7 keeps the record, whenever its interruptions land (RV-F2-1)", async () => {
    // A sign-out cut after its state: no owner, a new folder, the record still there. Row 7 must end the record; kept, it
    // is blocked beside a folder that is not its member's, its credential present. The interruptions alone, sent from
    // outside the app, land before the sign-out's native work or after all of it, never between its steps: LM15 has to
    // cut there itself.
    for (const value of [0, 0.25, 0.5, 0.99]) {
      const verdict = await lm15(identityWorld({ row7KeepsRecord: true }).context, { random: () => value });
      expect(verdict.status, `${value}: ${verdict.detail}`).toBe("fail");
      expect(verdict.detail, String(value)).toMatch(/cut after the state/);
    }
  });

  it("LM15 counts where each interrupted sign-out stopped before its relaunch, then cuts one after each step: rows 7, 6 and 6 (RV-F2-1)", async () => {
    // 0, 100 and 200 ms in turn: not begun, after the record (no restart yet), done (the restart's start ran).
    const afters = [0, 0.25, 0.5];
    let round = 0;
    const verdict = await lm15(identityWorld().context, { random: () => afters[round++ % afters.length]! });
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain(
      "stopped 4 not begun, 0 after the state, 3 after the record, 3 done, 0 at no point of the order; after the relaunch 4 signed in, in the same folder, with the credential; 6 signed out, the old folder gone; 0 a mix",
    );
    for (const [step, row, point, pending] of [
      ["state", 7, "after the state", "absent"],
      ["record", 6, "after the record", "present"],
      ["pictures", 6, "after the record", "present"],
    ] as const) {
      expect(verdict.detail).toContain(`the cut after the ${step}: the process exited with ${CUT_EXIT_CODE} after`);
      expect(verdict.detail).toContain(`the cut after the ${step}, before the relaunch: stopped ${point} (web-folder.json: owner none, notice none; the credential ${step === "state" ? "present" : "absent"}; the pending entry ${pending})`);
      expect(verdict.detail).toContain(`the cut after the ${step}, after the relaunch (row ${row}): signed out`);
      expect(verdict.detail).toContain(
        `the cut after the ${step}: the server told (POST /api/desktop/session/end with a bearer); the pending entry gone; the member's desktop session rows: 0; the private picture folders hold 0 entr(ies), the trash 0`,
      );
    }
  });

  it("LM15 fails when the build has no cut switch: the sign-out runs to its end and restarts (RV-F2-1)", async () => {
    const verdict = await lm15(identityWorld({ noCut: true }).context, { random: () => 0.5 });
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toMatch(/the cut after the state: the process exited with 0 after/);
    expect(verdict.detail).toMatch(/the cut after the state, before the relaunch: stopped after the record/);
  });

  it("tells where an interrupted sign-out stopped from web-folder.json, the credential and the restart (RV-F2-1)", () => {
    const before = { web: { folder: "a", owner: "t", notice: null }, tag: "t", folder: "a", main: true, restarted: false };
    const fresh = { folder: "b", owner: null, notice: null };
    expect(interruptedPoint(before)).toBe("notBegun");
    expect(interruptedPoint({ ...before, web: fresh })).toBe("afterState");
    expect(interruptedPoint({ ...before, web: fresh, main: false })).toBe("afterRecord");
    expect(interruptedPoint({ ...before, web: fresh, main: false, restarted: true })).toBe("done");
    for (const other of [
      { ...before, web: null },
      { ...before, restarted: true },
      { ...before, main: false },
      { ...before, web: { folder: "b", owner: "t", notice: null } },
      { ...before, web: { folder: "a", owner: null, notice: null } },
      { ...before, web: { folder: "a", owner: null, notice: null }, main: false },
      { ...before, web: { folder: "b", owner: "u", notice: null }, main: false },
      { ...before, web: fresh, restarted: true },
    ]) expect(interruptedPoint(other), JSON.stringify(other)).toBe("other");
  });

  it("puts the cut switch only in the environment of a launch that names a step, in place of any of its name in another case (RV-F2-1)", () => {
    const env = { PATH: "p", uniiverse_cut_after: "state", Uniiverse_Cut_After: "record", HTTPS_PROXY: "x" };
    expect(cutEnvironment(env, null)).toEqual({ PATH: "p", HTTPS_PROXY: "x" });
    for (const step of CUT_STEPS) expect(cutEnvironment(env, step)).toEqual({ PATH: "p", HTTPS_PROXY: "x", [CUT_VARIABLE]: step });
    expect(() => cutEnvironment(env, "all" as never)).toThrow(/no step of an identity change/);
  });

  it("names the shell's own switch: its variable, its exit code and its steps in the order of an identity change (src-tauri/src/commands.rs)", () => {
    const commands = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src-tauri", "src", "commands.rs"), "utf8");
    expect(commands).toContain(`pub const CUT_VARIABLE: &str = "${CUT_VARIABLE}";`);
    expect(commands).toContain(`pub const CUT_EXIT_CODE: i32 = ${CUT_EXIT_CODE};`);
    const variant = (step: string) => step[0]!.toUpperCase() + step.slice(1);
    const cutStep = commands.slice(commands.indexOf("pub fn cut_step("));
    const arms = [...cutStep.slice(0, cutStep.indexOf("\n}\n")).matchAll(/"([a-z]+)" => Some\(Step::([A-Za-z]+)\)/g)].map((arm) => [arm[1], arm[2]]);
    expect(arms).toEqual(CUT_STEPS.map((step) => [step, variant(step)]));
    const steps = commands.slice(commands.indexOf("pub enum Step {"));
    const variants = [...steps.slice(0, steps.indexOf("\n}\n")).matchAll(/^ {4}([A-Z][a-z]+),$/gm)].map((line) => line[1]);
    expect(variants).toEqual(CUT_STEPS.map(variant));
  });

  it("native-check.mjs gives the switch to the launch that names it alone (RV-F2-1)", () => {
    // Every launch's environment comes from the check's own, which loses the switch as the check starts; only the
    // attached launch that names a step gets it back.
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    const cleared = nativeCheck.indexOf("for (const key of Object.keys(process.env)) if (key.toUpperCase() === CUT_VARIABLE) delete process.env[key];");
    expect(cleared).toBeGreaterThan(0);
    expect(cleared).toBeLessThan(nativeCheck.indexOf("spawn(app, "));
    expect(nativeCheck).toContain("const env = cutEnvironment(attachEnvironment(process.env, refusingProxy), cut);");
  });

  it("LM16 fails when the notice does not show again for B, and when A's markers are left", async () => {
    expect((await lm16(identityWorld({ noNotice: true }).context)).status).toBe("fail");
    expect((await lm16(identityWorld({ leaveMarker: true }).context)).status).toBe("fail");
  });

  it("LM16 looks for the markers A wrote, not A's username, which B's copy of the team's data holds as A's display name", async () => {
    const { context, w } = identityWorld();
    const verdict = await lm16(context);
    expect(verdict.status, verdict.detail).toBe("pass");
    // A's copy and B's: B's was still there when A's markers were looked for.
    expect(w.copies.size).toBe(2);
    expect((await lm16(identityWorld({ leaveUsername: true }).context)).status).toBe("pass");
  });

  it("LM17 fails its Web Data part with autofill on (the calibration), and when a marker is left", async () => {
    const calibration = await lm17(identityWorld({ autofill: true }).context);
    expect(calibration.status).toBe("fail");
    expect(calibration.detail).toMatch(/^the member's folder's Web Data and Login Data, copied and read after the exit: 2 database\(s\) read; autofill rows with the username: 1/);
    expect((await lm17(identityWorld({ leaveMarker: true }).context)).status).toBe("fail");
  });

  it("LM17 fails when the username is left after the sign-out, the marker the form typed", async () => {
    const verdict = await lm17(identityWorld({ leaveUsername: true }).context);
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toMatch(/^after the sign-out and the exit of every app process, the markers found in 1 place\(s\)/);
  });

  it("LM16, LM17, LM21 and LM21b fail when their last scan, once every process of the app exited, could not read a file or did not finish: such a file may hold a marker (RV-X-A7)", async () => {
    for (const [name, check] of [["LM16", lm16], ["LM17", lm17], ["LM21", lm21], ["LM21b", lm21b]] as const) {
      const unread = await check(identityWorld({ unreadableAfterExit: true }).context);
      expect(unread.status, `${name}: ${unread.detail}`).toBe("fail");
      expect(unread.detail, name).toMatch(/(?:exited|the exit of every app process), (?:A's |the )?markers? found in 0 place\(s\) \(0 found; 1 could not be read \(EPERM 1\)\)/);
      const unfinished = await check(identityWorld({ unfinishedAfterExit: true }).context);
      expect(unfinished.status, `${name}: ${unfinished.detail}`).toBe("fail");
      expect(unfinished.detail, name).toMatch(/the scan stopped at its deadline, unfinished/);
    }
  });

  it("LM21 and LM21b fail when the ended account keeps its credential; LM21c fails when a signed-out end check deletes", async () => {
    expect((await lm21(identityWorld({ keepCredential: true }).context)).status).toBe("fail");
    expect((await lm21b(identityWorld({ keepCredential: true }).context)).status).toBe("fail");
    expect((await lm21c(identityWorld({ deleteWhenSignedOut: true }).context)).status).toBe("fail");
  });

  it("a reset that refuses fails the check before it touches anything", async () => {
    const { context } = identityWorld();
    const refused = { ...context, reset: async () => ({ ok: false, refused: "the app's data folder was there before the check ran", processes: null, folder: null, credentials: null, authFailures: null }) };
    for (const check of Object.values(checks)) expect(await check(refused)).toEqual({ status: "fail", detail: "the reset refused: the app's data folder was there before the check ran" });
  });

  it("reads web-folder.json's folder, owner and notice, and nothing that is not format 1", () => {
    expect(webState(JSON.stringify({ format: 1, origin: "o", folder: "0123456789abcdef", owner: null, disk: true, notice: "accountEnded" }))).toEqual({ folder: "0123456789abcdef", owner: null, notice: "accountEnded" });
    expect(webState(JSON.stringify({ format: 1, origin: "o", folder: "0123456789abcdef", owner: "ab", disk: false, notice: null }))).toEqual({ folder: "0123456789abcdef", owner: "ab", notice: null });
    for (const text of [null, "", "{", "[]", JSON.stringify({ format: 2, folder: "x" }), JSON.stringify({ format: 1 })]) expect(webState(text), String(text)).toBeNull();
  });

  it("tells LM15's two outcomes from a mix", () => {
    const base = { state: "live", member: true, web: { folder: "a", owner: "t", notice: null }, tag: "t", folder: "a", credential: true, gone: null };
    expect(interruptedOutcome(base).kind).toBe("signedIn");
    expect(interruptedOutcome({ ...base, state: "none", member: false, web: { folder: "b", owner: null, notice: null }, credential: false, gone: true }).kind).toBe("signedOut");
    for (const mix of [
      { ...base, credential: false },
      { ...base, web: { folder: "b", owner: "t", notice: null } },
      { ...base, state: "none", member: false, web: { folder: "b", owner: null, notice: null }, credential: true, gone: true },
      { ...base, state: "none", member: false, web: { folder: "b", owner: null, notice: null }, credential: false, gone: false },
      { ...base, state: "none", member: false, web: { folder: "a", owner: null, notice: null }, credential: false, gone: null },
    ]) expect(interruptedOutcome(mix).kind, JSON.stringify(mix)).toBe("mix");
  });

  it("runs in step B, after the disk pass's second check, in the plan's order, and native-check.mjs skips them off Windows with their reason", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    const names = ["lm13", "lm14", "lm15", "lm16", "lm17", "lm21", "lm21b", "lm21c", "lm22"];
    // 8ab's protection rows run after them, each from a reset of its own (runProtectionRows): step B's
    // list is the order the step runs, which the tally's "no outcome" pass and a calibration's skips follow.
    const protection = ["lm28", "lm23", "lm27", "lm25", "lm26", "lm24"];
    // LM20 (8w) last, after every other row's sign-ins: the throttle.
    expect(localChecksOf("B")).toEqual([LOCAL_CHECKS.diskOff!.name, ...[...names, ...protection, "lm20"].map((name) => LOCAL_CHECKS[name]!.name)]);
    let at = nativeCheck.indexOf("record(LOCAL_CHECKS.diskOff.name, ");
    expect(at).toBeGreaterThan(0);
    for (const name of names) {
      const decided = nativeCheck.indexOf(`decide(LOCAL_CHECKS.${name}.name, await ${name}(changes))`);
      expect(decided, name).toBeGreaterThan(at);
      at = decided;
    }
    const protectionRows = nativeCheck.indexOf('if (step === "B" && !CALIBRATION_BUILD) await runProtectionRows(harness, decide, diskPass !== null);');
    expect(protectionRows).toBeGreaterThan(at);
    expect(nativeCheck.indexOf('if (step === "B" && !CALIBRATION_BUILD) await run("lm20", async () => decide(LOCAL_CHECKS.lm20.name, await lm20(sessionContext)));')).toBeGreaterThan(protectionRows);
    expect(nativeCheck).toMatch(/if \(!windows\) for \(const name of IDENTITY_CHECKS\) skip\(LOCAL_CHECKS\[name\]\.name, /);
  });

  it("signs out through the account menu in native-check.mjs's harness as a member does: the visible trigger, then the menu's own Sign out, clicked through WebDriver; then the restart, followed", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    const menu = nativeCheck.slice(nativeCheck.indexOf("menuSignOut: async () => {"), nativeCheck.indexOf("interruptSignOut: async (how, after) => {"));
    expect(menu).toMatch(/^menuSignOut: async \(\) => \{/);
    expect(menu).toContain('[data-testid="account-menu-button"]');
    // The page first: the start settled (a Disk start makes its copy after the notice's Continue), then the frame's
    // trigger waited for until it shows (run 50540987292's LM13 looked once, before the page had rendered).
    const settled = menu.indexOf("await settledStart()");
    const waited = menu.indexOf(`await until("the account menu's trigger", `);
    expect(settled).toBeGreaterThan(0);
    expect(waited).toBeGreaterThan(settled);
    expect(menu.indexOf('[data-testid="account-menu-button"]')).toBeGreaterThan(waited);
    expect(menu).toMatch(/MENU_SHOWS_WITHIN\)\.catch\(\(\) => false\);/);
    expect(menu).toContain("no account menu trigger showed within ${MENU_SHOWS_WITHIN / 1000} s");
    expect(menu).toContain(`await click('[data-native-check="account-menu"]');`);
    expect(menu).toContain(`await click('[data-testid="account-menu"] [data-testid="sign-out"]').catch(() => undefined);`);
    expect(menu).toContain("const restart = await awaitRestart(before);");
    expect(menu).toContain("await letGo(restart.process);");
    // No script submits the form or calls sign_out for it.
    expect(menu).not.toMatch(/requestSubmit|\.submit\(|invoke\("sign_out"\)/);
  });

  it("looks for a member's username in native-check.mjs's harness only when a check asks (LM17): another member's copy holds it as a display name", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    const harness = nativeCheck.slice(nativeCheck.indexOf("markersIn: async ("), nativeCheck.indexOf("webData: async ("));
    expect(harness).toMatch(/^markersIn: async \(key, folder, \{ username = false \} = \{\}\) => \{/);
    expect(harness).toContain('...(folder === null && username ? [{ name: "username", text: members[key].username }] : [])');
  });

  it("reads again after the exit, says what it could not read and where, and leaves the check's own folder out of %TEMP%, as LM23's places do (RV-X-A7)", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    const harness = nativeCheck.slice(nativeCheck.indexOf("markersIn: async ("), nativeCheck.indexOf("webData: async ("));
    // The scan after the exit (folder null) reads again while something could not be read (scanAfterExit); the control keeps its own wait.
    expect(harness).toContain("markerScan.scanAfterExit(");
    expect(harness).toContain("unreadable: scan.unreadable, unfinished: scan.unfinished");
    // The places with something unread are named, by their words, never their paths.
    expect(harness).toContain("unreadableIn(scan, places, markers)");
    const everywhere = nativeCheck.slice(nativeCheck.indexOf("const everywhere = () => ["), nativeCheck.indexOf("/** The status's fields the checks compare. */"));
    expect(everywhere).toContain('{ place: "%TEMP%", path: tmpdir(), newerThan: runStarted, except: [scratch] }');
    // In the disk pass the app's folder is the mounted volume's root, whose SYSTEM-only folder the scans leave out (run 50601239016).
    expect(everywhere).toContain("appFolderPlace(localDataFolder, { mounted: diskPass !== null })");
    expect(everywhere).not.toContain('{ place: "the app\'s folder", path: localDataFolder }');
    // LM25's scan of the VHDX reads again too, and leaves out the same folder.
    const volume = nativeCheck.slice(nativeCheck.indexOf("scanVolume: async () => {"), nativeCheck.indexOf("gateCase: async ("));
    expect(volume).toContain("markerScan.scanAfterExit(");
    expect(volume).toContain("except: [join(volume, VOLUME_SYSTEM_FOLDER)]");
  });
});

/*
  LM22 (8w; 8z and 8v, with 8p and 8s) against the same model of the shell, with what the
  certification account adds: the save on Settings, which the server refuses for an account that can
  only view and the page shows with 8v's message; the account's row, compared before and after; and
  the harness's close of the window, after which the account has ended as a deactivation ends one
  (the account inactive, its desktop session noted: sessions.ts, accountEnded).
*/
interface CertificationFaults extends Faults {
  /** The refused save shows nothing. */
  noMessage?: boolean;
  /** The save changes the account's row. */
  rowChanged?: boolean;
  /** The harness's close changes nothing. */
  notClosed?: boolean;
}

function certificationWorld(faults: CertificationFaults = {}) {
  const { context, w } = identityWorld(faults);
  let row = "the account's row";
  const certification: CertificationContext = {
    ...context,
    save: async () => {
      if (faults.rowChanged) row = "the account's row, changed";
      return { shown: !faults.noMessage };
    },
    accountRow: async () => row,
    closeWindow: async () => {
      if (faults.notClosed) return { closed: false, ended: 0 };
      const ended = w.rows.get("certification") ?? 0;
      w.deactivated.add("certification");
      w.rows.set("certification", 0);
      return { closed: true, ended };
    },
  };
  return { context: certification, w };
}

describe("LM22 (8w): the certification account, signed in through the form, refused a save, then ended by the window's close", () => {
  it("passes when the app, the server and the harness do what 8z, 8v and 8p build", async () => {
    const { context, w } = certificationWorld();
    const verdict = await lm22(context);
    expect(verdict.status, verdict.detail).toBe("pass");
    // The relaunch's refresh, answered 401, then the new process's start on a new folder.
    expect(w.requests.filter((r) => r.method === "GET" && r.path === "/api/desktop/session").map((r) => r.status)).toEqual([401]);
    expect(verdict.detail).toMatch(/the read-only message shown/);
    expect(verdict.detail).toMatch(/the harness closed the window: its 1 session ended/);
  });

  it("fails when the save's refusal shows nothing, or the save changed the account's row", async () => {
    const silent = await lm22(certificationWorld({ noMessage: true }).context);
    expect(silent.status).toBe("fail");
    expect(silent.detail).toMatch(/^a save on Settings: the read-only message NOT SHOWN/);
    const changed = await lm22(certificationWorld({ rowChanged: true }).context);
    expect(changed.status).toBe("fail");
    expect(changed.detail).toMatch(/^the account's row unchanged by the save: NO/);
  });

  it("fails when the window is not closed: the relaunch neither ends the account nor restarts", async () => {
    const verdict = await lm22(certificationWorld({ notClosed: true }).context);
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toMatch(/^the harness closed the window: NO/);
  });

  it("fails when the app does not come back, keeps the old folder, or keeps the credential", async () => {
    for (const fault of [{ noRestart: true }, { noSweep: true }, { keepCredential: true }] as CertificationFaults[]) {
      expect((await lm22(certificationWorld(fault).context)).status, JSON.stringify(fault)).toBe("fail");
    }
  });

  it("fails when the sign-in leaves no desktop row, or more than one", async () => {
    const { context } = certificationWorld();
    for (const rows of [0, 2]) expect((await lm22({ ...context, rows: async () => rows })).status, String(rows)).toBe("fail");
  });

  it("fails before it touches anything when the reset refuses", async () => {
    const { context } = certificationWorld();
    const refused = { ...context, reset: async () => ({ ok: false, refused: "the app's data folder was there before the check ran", processes: null, folder: null, credentials: null, authFailures: null }) };
    expect(await lm22(refused)).toEqual({ status: "fail", detail: "the reset refused: the app's data folder was there before the check ran" });
  });

  it("expects 8v's message for a refused write, the one 8z's server names (CERTIFICATION_VIEW_ONLY)", async () => {
    const { CERTIFICATION_VIEW_ONLY } = await import("@/server/auth/certification-account");
    expect(READ_ONLY_MESSAGE).toBe(CERTIFICATION_VIEW_ONLY);
    // 8v's action call gives a write's certification refusal this message (src/platform/server-actions.ts; its own test proves it).
    const serverActions = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "platform", "server-actions.ts"), "utf8");
    expect(serverActions).toContain(`case "certification":\n      return read ? "This isn't available to this account." : ${JSON.stringify(READ_ONLY_MESSAGE)};`);
  });

  it("is step B's, after LM21c, its harness native-check.mjs's identity harness with the save, the account's row and the close", () => {
    expect(LOCAL_CHECKS.lm22!.step).toBe("B");
    expect(LOCAL_CHECKS.lm22!.name).toMatch(/^LM22 \(8z, 8v\): /);
    // Directly after LM21c, the last of 8p's identity rows; 8ab's protection rows follow it.
    expect(localChecksOf("B").indexOf(LOCAL_CHECKS.lm22!.name)).toBe(localChecksOf("B").indexOf(LOCAL_CHECKS.lm21c!.name) + 1);
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    expect(nativeCheck).toContain('const IDENTITY_CHECKS = ["lm13", "lm14", "lm15", "lm16", "lm17", "lm21", "lm21b", "lm21c", "lm22"];');
    expect(nativeCheck).toContain('await run("lm22", async () => decide(LOCAL_CHECKS.lm22.name, await lm22(changes)));');
    const harness = nativeCheck.slice(nativeCheck.indexOf("const changes = {"), nativeCheck.indexOf("let makeMember = null;"));
    for (const method of ["save: async () => {", "accountRow: async (key) =>", "closeWindow: async () => {"]) expect(harness, method).toContain(method);
  });
});

describe("8v's local checks: the session while the app is open (LM6, LM7, LM8, LM10, LM11, LM18)", () => {
  /** The page's words these checks compare stay the page's own. */
  it("compares the page's own words: the connection message and setupOnWebsite's buttons", () => {
    expect(CONNECTION_MESSAGE).toBe(SIGN_IN_MESSAGES.unreachable);
    expect(SETUP_BUTTONS).toEqual(sessionScreen("setupOnWebsite").actions.map((action) => ACTION_LABELS[action]));
  });

  it("names the session's endpoints in each form the shell must refuse: with a query and with a trailing slash", () => {
    expect(SESSION_PATHS).toEqual(["/api/desktop/session", "/api/desktop/session?x=1", "/api/desktop/session/", "/api/desktop/session/end", "/api/desktop/session/end?x=1", "/api/desktop/session/end/"]);
  });

  it("goes through the encryption notice by its own screen and its own Continue, the screen's first action (D4 #1, decideStart's row 13)", () => {
    expect(NOTICE_SCREEN).toBe("encryptionNotice");
    expect(sessionScreen("encryptionNotice").actions[0]).toBe("continue");
    expect(ACTION_LABELS.continue).toBe("Continue");
    // start-screen.tsx marks a session screen with its kind and gives each of its buttons the test id start-<action>.
    const startScreen = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/platform/start-screen.tsx"), "utf8");
    expect(startScreen).toContain('data-testid="start-session" data-kind={view.screen}');
    expect(startScreen).toContain("data-testid={`start-${action}`}");
    expect(NOTICE_CONTINUE).toBe('[data-testid="start-continue"]');
    // Continue makes the folder's first copy before the app opens: its wait is the longest of the checks'.
    expect(COPY_WITHIN).toBeGreaterThan(SHOWN_WITHIN);
    expect(COPY_WITHIN).toBeGreaterThanOrEqual(BACK_WITHIN);
  });

  it("reads the copy on disk by its two entries in the private file system's root, as copy-files.ts names them", () => {
    expect(COPY_DIRECTORY).toBe(COPY_NAME);
    expect(COPY_SEAL).toBe(SEAL_NAME);
  });

  it("reads the start's mode from the status's copy as the page reads it: disk or memory, and nothing else", () => {
    expect(copyModeOf({ state: "live", copy: "disk" })).toBe("disk");
    expect(copyModeOf({ state: "none", copy: "memory" })).toBe("memory");
    for (const status of [{ state: "live", copy: "Disk" }, { state: "live", copy: null }, { state: "live", copy: true }, { state: "live" }, null, undefined, "disk", ["disk"]]) {
      expect(copyModeOf(status), JSON.stringify(status)).toBeNull();
    }
  });

  describe("the copy's entries, read in the window", () => {
    const SEALED_ID = "c0ffee00-0000-4000-8000-000000000001";
    const ACCOUNT = "00000000-0000-4000-8000-0000000000a1";
    /** A seal as copy-files.ts writes it. */
    const sealText = (fields: Record<string, unknown> = {}) =>
      JSON.stringify({ format: 1, copyId: SEALED_ID, createdAt: "2026-12-19T00:00:00.000Z", createdBy: "empty", pgMajor: 19, app: "2.0.0", account: ACCOUNT, ...fields });
    type Entry = { directory: true } | { text: string } | { refused: string };
    /** A private file system's root, as a FileSystemDirectoryHandle answers: NotFoundError for no entry, TypeMismatchError for one of the other kind, or the refusal an entry is given. */
    const rootOf = (entries: Record<string, Entry>): CopyEntriesRoot => ({
      getDirectoryHandle: async (name) => {
        const entry = entries[name];
        if (!entry) throw new DOMException("not found", "NotFoundError");
        if ("refused" in entry) throw new DOMException("refused", entry.refused);
        if (!("directory" in entry)) throw new DOMException("a file", "TypeMismatchError");
        return {};
      },
      getFileHandle: async (name) => {
        const entry = entries[name];
        if (!entry) throw new DOMException("not found", "NotFoundError");
        if ("refused" in entry) throw new DOMException("refused", entry.refused);
        if (!("text" in entry)) throw new DOMException("a directory", "TypeMismatchError");
        return { getFile: async () => ({ text: async () => entry.text }) };
      },
    });
    /**
     * COPY_READ as native-check.mjs sends it to the window: a function of its own made from the script's text, with no
     * scope but the global one, whose navigator is the window's (its storage's getDirectory the root, or hidden in Memory).
     */
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (body: string) => (...args: unknown[]) => Promise<CopyEntries>;
    const inWindow = async (root: CopyEntriesRoot, { memory = false } = {}) => {
      const scope = { navigator: { storage: { getDirectory: async () => root } } };
      if (memory) hideOpfs(scope);
      vi.stubGlobal("navigator", scope.navigator);
      try {
        return await new AsyncFunction(COPY_READ)(COPY_DIRECTORY, COPY_SEAL);
      } finally {
        vi.unstubAllGlobals();
      }
    };
    const readers = [
      ["copyEntries", (root: CopyEntriesRoot) => copyEntries(root, COPY_DIRECTORY, COPY_SEAL)],
      ["COPY_READ in the window", (root: CopyEntriesRoot) => inWindow(root)],
    ] as const;

    it("reads the directory and the seal's copyId and account, each entry there or not", async () => {
      for (const [how, read] of readers) {
        expect(await read(rootOf({ [COPY_DIRECTORY]: { directory: true }, [COPY_SEAL]: { text: sealText() } })), how).toEqual({ directory: true, sealed: true, copyId: SEALED_ID, account: ACCOUNT });
        expect(await read(rootOf({})), how).toEqual({ directory: false, sealed: false, copyId: null, account: null });
        expect(await read(rootOf({ [COPY_DIRECTORY]: { directory: true } })), how).toEqual({ directory: true, sealed: false, copyId: null, account: null });
        expect(await read(rootOf({ [COPY_SEAL]: { text: sealText() } })), how).toEqual({ directory: false, sealed: true, copyId: SEALED_ID, account: ACCOUNT });
        // Sealed for none: a seal made before 8s names no account.
        for (const fields of [{ account: null }, { account: "" }, { account: undefined }, { account: 7 }]) {
          expect(await read(rootOf({ [COPY_DIRECTORY]: { directory: true }, [COPY_SEAL]: { text: sealText(fields) } })), `${how}: ${JSON.stringify(fields)}`).toEqual({ directory: true, sealed: true, copyId: SEALED_ID, account: null });
        }
        // The control check's directory, or anything else in the root, is not the copy.
        expect(await read(rootOf({ "uniiverse-copy-control": { directory: true }, other: { text: sealText() } })), how).toEqual({ directory: false, sealed: false, copyId: null, account: null });
      }
    });

    it("counts a seal that does not read as one as no seal, and an entry of the other kind as no entry, as copy-files.ts does", async () => {
      for (const [how, read] of readers) {
        for (const text of ["not json", "null", "[]", '"a seal"', JSON.stringify({ copyId: 7, account: ACCOUNT }), JSON.stringify({ copyId: "", account: ACCOUNT }), JSON.stringify({ account: ACCOUNT })]) {
          expect(await read(rootOf({ [COPY_DIRECTORY]: { directory: true }, [COPY_SEAL]: { text } })), `${how}: ${text}`).toEqual({ directory: true, sealed: false, copyId: null, account: null });
        }
        // The copy's name a file, the seal's a directory.
        expect(await read(rootOf({ [COPY_DIRECTORY]: { text: sealText() }, [COPY_SEAL]: { directory: true } })), how).toEqual({ directory: false, sealed: false, copyId: null, account: null });
      }
    });

    it("leaves the copy unread on any other refusal, of either entry, and in a Memory start's window", async () => {
      for (const [how, read] of readers) {
        for (const refused of ["NotAllowedError", "NoModificationAllowedError", "SecurityError", "InvalidStateError"]) {
          await expect(read(rootOf({ [COPY_DIRECTORY]: { refused }, [COPY_SEAL]: { text: sealText() } })), `${how}: the directory, ${refused}`).rejects.toMatchObject({ name: refused });
          await expect(read(rootOf({ [COPY_DIRECTORY]: { directory: true }, [COPY_SEAL]: { refused } })), `${how}: the seal, ${refused}`).rejects.toMatchObject({ name: refused });
        }
      }
      // A Memory start takes the private file system away from the window (opfs-guard.ts): nothing is read.
      await expect(inWindow(rootOf({ [COPY_DIRECTORY]: { directory: true }, [COPY_SEAL]: { text: sealText() } }), { memory: true })).rejects.toMatchObject({ name: "NotAllowedError" });
    });

    it("tells in the harness whether the seal names the member, and gives no account further", () => {
      const entries: CopyEntries = { directory: true, sealed: true, copyId: SEALED_ID, account: ACCOUNT };
      expect(copyOnDiskFor(entries, ACCOUNT)).toEqual({ directory: true, sealed: true, member: true, copyId: SEALED_ID });
      expect(copyOnDiskFor(entries, "00000000-0000-4000-8000-0000000000b2")).toEqual({ directory: true, sealed: true, member: false, copyId: SEALED_ID });
      expect(copyOnDiskFor({ ...entries, account: null }, ACCOUNT)).toEqual({ directory: true, sealed: true, member: false, copyId: SEALED_ID });
      expect(copyOnDiskFor({ directory: false, sealed: false, copyId: null, account: null }, ACCOUNT)).toEqual({ directory: false, sealed: false, member: false, copyId: null });
      // A seal with no copyId is no seal, whatever it names.
      expect(copyOnDiskFor({ ...entries, copyId: null }, ACCOUNT)).toEqual({ directory: true, sealed: false, member: false, copyId: null });
      expect(Object.keys(copyOnDiskFor(entries, ACCOUNT))).not.toContain("account");
    });
  });

  it("reads, in native-check.mjs's harness, the status's copy, the copy on disk through COPY_READ in the window, and whether the run is the disk pass", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    const harness = nativeCheck.slice(nativeCheck.indexOf("const sessionContext = {"), nativeCheck.indexOf("/** A local check's outcome, as record and skip take it. */"));
    expect(harness.length).toBeGreaterThan(0);
    expect(harness).toContain("copy: copyModeOf(value)");
    expect(harness).toContain("inPage(COPY_READ, [COPY_DIRECTORY, COPY_SEAL])");
    expect(harness).toContain("copyOnDiskFor(read.value, member.id)");
    expect(harness).toContain("inDiskPass: () => diskPass !== null");
  });

  it("says what the copy on disk is in words alone, never its copyId or account, and tells copies apart by their copyId", () => {
    const sealed: CopyOnDisk = { directory: true, sealed: true, member: true, copyId: "c0ffee00-0000-4000-8000-000000000001" };
    const none: CopyOnDisk = { directory: false, sealed: false, member: false, copyId: null };
    expect(sealedFor(sealed)).toBe(true);
    expect(noCopy(sealed)).toBe(false);
    expect(describeCopy(sealed)).toBe("a copy sealed for the member");
    expect(sealedFor({ ...sealed, member: false })).toBe(false);
    expect(describeCopy({ ...sealed, member: false })).toBe("a copy sealed for another account, or for none");
    expect(describeCopy({ directory: true, sealed: false, member: false, copyId: null })).toBe("a directory with no seal (a copy never finished)");
    expect(noCopy({ directory: true, sealed: false, member: false, copyId: null })).toBe(false);
    expect(describeCopy({ ...sealed, directory: false })).toBe("a seal with no directory");
    expect(sealedFor({ ...sealed, directory: false })).toBe(false);
    expect(noCopy({ ...sealed, directory: false })).toBe(false);
    expect(noCopy(none)).toBe(true);
    expect(sealedFor(none)).toBe(false);
    expect(describeCopy(none)).toBe("none");
    // Not read (a Memory start's window has no private file system, or the read failed): neither a copy nor none.
    expect(noCopy(null)).toBe(false);
    expect(sealedFor(null)).toBe(false);
    expect(describeCopy(null)).toBe("unread");
    expect(sameCopy(sealed, { ...sealed })).toBe(true);
    expect(sameCopy(sealed, { ...sealed, copyId: "c0ffee00-0000-4000-8000-000000000002" })).toBe(false);
    expect(sameCopy(sealed, { ...sealed, member: false })).toBe(false);
    expect(sameCopy(sealed, none)).toBe(false);
    expect(sameCopy(sealed, null)).toBe(false);
    expect(sameCopy(null, null)).toBe(false);
    expect(sameCopy({ ...sealed, copyId: null }, { ...sealed, copyId: null })).toBe(false);
    for (const seen of [sealed, { ...sealed, member: false }, none, null]) expect(describeCopy(seen)).not.toMatch(/c0ffee00|0000-4000/);
  });

  const outcome = (fields: Partial<StartOutcome>): StartOutcome => ({ path: APP_PAGE, heading: "Settings", screen: null, buttons: [], stop: null, alert: null, failed: false, named: true, document: null, ...fields });
  /** The page's own names, which the stand-ins below use: the notice's kind (session-screens.ts) and its Continue's test id (start-screen.tsx). */
  const NOTICE_KIND = "encryptionNotice";
  const CONTINUE_BUTTON = '[data-testid="start-continue"]';
  /** The encryption notice as the start draws it: a session screen with Continue and Sign out on this PC, nothing of the app. */
  const noticeAt = (path: string, document: string | null = null): StartOutcome =>
    outcome({ path, heading: sessionScreen(NOTICE_KIND).title, screen: NOTICE_KIND, buttons: sessionScreen(NOTICE_KIND).actions.map((action) => ACTION_LABELS[action]), named: false, document });

  it("counts the app's page as open only at its path, with its heading and the account's name, and no screen", () => {
    expect(appOpened(outcome({}))).toBe(true);
    for (const fields of [{ path: "/login" }, { heading: null }, { named: false }, { screen: "connectionNeeded" }, { stop: "damaged" }, { failed: true }]) expect(appOpened(outcome(fields)), JSON.stringify(fields)).toBe(false);
    expect(appOpened(noticeAt(APP_PAGE))).toBe(false);
    expect(appOpened(null)).toBe(false);
  });

  it("describes where the start left the window with the app's own headings alone: a page's heading can hold a member's name", () => {
    expect(describeOutcome(outcome({}))).toBe('at /settings: the heading "Settings", the account\'s name shown');
    expect(describeOutcome(outcome({ path: "/overview", heading: "member-abc123" }))).toBe("at /overview: a page's heading, the account's name shown");
    expect(describeOutcome(outcome({ screen: "connectionNeeded", heading: "The server is needed to continue" }))).toBe("at /settings: the connectionNeeded screen");
    expect(describeOutcome(noticeAt(APP_PAGE))).toBe("at /settings: the encryptionNotice screen");
    expect(describeOutcome(null)).toBe("nothing within its wait");
  });

  describe("throughNotice: a start that would open the app, through the encryption notice as a member goes through it", () => {
    /** A window showing `first`; the notice's Continue opens the app in the same document, unless `opens` is false or the button cannot be pressed. */
    const shownWindow = (first: StartOutcome | null, { opens = true, pressable = true } = {}) => {
      const seen = { now: first, clicks: [] as string[] };
      const context = {
        click: async (selector: string) => {
          if (!pressable) throw new Error("WebDriver POST /element: no such element");
          seen.clicks.push(selector);
          if (opens && selector === CONTINUE_BUTTON && seen.now?.screen === NOTICE_KIND) seen.now = outcome({ path: seen.now.path, document: seen.now.document });
        },
        now: async () => seen.now,
        waitFor: async <T>(test: () => Promise<T | null>) => {
          for (let i = 0; i < 3; i++) {
            const value = await test();
            if (value) return value;
          }
          return null;
        },
      } as unknown as SessionContext;
      return { seen, context };
    };

    it("in a Disk start's fresh web folder, presses the notice's own Continue and gives the app once it opens, in the same document", async () => {
      const notice = noticeAt(APP_PAGE, "mark-1");
      const { seen, context } = shownWindow(notice);
      expect(await throughNotice(context, notice, { disk: true, fresh: true, opened: appOpened })).toEqual({ outcome: outcome({ document: "mark-1" }), notice: true, problem: null });
      expect(seen.clicks).toEqual([CONTINUE_BUTTON]);
    });

    it("fails a Disk start whose fresh web folder opens the app with no notice first; a Memory start, and a later start in the same folder, open it so", async () => {
      const app = outcome({});
      const { seen, context } = shownWindow(app);
      expect(await throughNotice(context, app, { disk: true, fresh: true, opened: appOpened })).toEqual({ outcome: app, notice: false, problem: "a Disk start in a fresh web folder opened the app with no encryption notice before the first copy" });
      expect(await throughNotice(context, app, { disk: false, fresh: true, opened: appOpened })).toEqual({ outcome: app, notice: false, problem: null });
      expect(await throughNotice(context, app, { disk: true, fresh: false, opened: appOpened })).toEqual({ outcome: app, notice: false, problem: null });
      expect(seen.clicks).toEqual([]);
    });

    it("fails the notice in a Memory start, and again in a web folder where it showed, pressing nothing", async () => {
      const notice = noticeAt(APP_PAGE);
      const { seen, context } = shownWindow(notice);
      expect(await throughNotice(context, notice, { disk: false, fresh: true, opened: appOpened })).toEqual({ outcome: notice, notice: true, problem: "the encryption notice showed in a Memory start" });
      expect(await throughNotice(context, notice, { disk: false, fresh: false, opened: appOpened })).toEqual({ outcome: notice, notice: true, problem: "the encryption notice showed in a Memory start" });
      expect(await throughNotice(context, notice, { disk: true, fresh: false, opened: appOpened })).toEqual({ outcome: notice, notice: true, problem: "the encryption notice showed again, in a web folder where it had shown" });
      expect(seen.clicks).toEqual([]);
    });

    it("fails when Continue opens nothing within its wait, or cannot be pressed, saying where the window is", async () => {
      const notice = noticeAt(APP_PAGE);
      const stays = shownWindow(notice, { opens: false });
      expect(await throughNotice(stays.context, notice, { disk: true, fresh: true, opened: appOpened })).toEqual({
        outcome: notice,
        notice: true,
        problem: `the app did not open within ${COPY_WITHIN / 1000} s of the encryption notice's Continue (at /settings: the encryptionNotice screen)`,
      });
      expect(stays.seen.clicks).toEqual([CONTINUE_BUTTON]);
      const stuck = shownWindow(notice, { pressable: false });
      expect(await throughNotice(stuck.context, notice, { disk: true, fresh: true, opened: appOpened })).toEqual({ outcome: notice, notice: true, problem: "the encryption notice's Continue could not be pressed" });
    });

    it("stops waiting once Continue ends the start elsewhere: a failed start, a stop screen, or another session screen", async () => {
      const notice = noticeAt(APP_PAGE);
      for (const [ended, said] of [
        [outcome({ failed: true, named: false, heading: null }), "at /settings: the start failed"],
        [outcome({ stop: "storage", named: false, heading: null }), "at /settings: the start screen's storage stop screen"],
        [outcome({ screen: "foreignCopy", named: false, heading: null }), "at /settings: the foreignCopy screen"],
      ] as const) {
        const polls = { count: 0 };
        const { seen, context } = shownWindow(notice);
        const continued = {
          ...context,
          click: async (selector: string) => {
            await context.click(selector);
            seen.now = ended;
          },
          now: async () => {
            polls.count += 1;
            return seen.now;
          },
          waitFor: async <T>(test: () => Promise<T | null>) => test(),
        } as unknown as SessionContext;
        expect(await throughNotice(continued, notice, { disk: true, fresh: true, opened: appOpened }), said).toEqual({ outcome: ended, notice: true, problem: `the encryption notice's Continue did not open the app (${said})` });
        expect(seen.clicks).toEqual([CONTINUE_BUTTON]);
        // Its first look was enough: the wait did not run out.
        expect(polls.count).toBe(1);
      }
    });

    it("leaves any other screen to its check: connectionNeeded, a stop screen, a failed start, or nothing at all", async () => {
      for (const shown of [outcome({ screen: "connectionNeeded", named: false }), outcome({ stop: "damaged", named: false }), outcome({ failed: true, named: false }), null]) {
        const { seen, context } = shownWindow(shown);
        expect(await throughNotice(context, shown, { disk: true, fresh: true, opened: appOpened }), JSON.stringify(shown)).toEqual({ outcome: shown, notice: false, problem: null });
        expect(seen.clicks).toEqual([]);
      }
    });
  });

  /*
    A stand-in app and server, as the checks drive them through the harness: a member signs in, the
    start opens the page for a live session (the check first, at the server), the focus refreshes,
    the server's changes end the session or change its snapshot, the forms send their actions, and
    the server can be stopped. The start's mode is the shell's (status.copy): a Disk start, as in the
    disk pass (K18), shows the encryption notice in a fresh web folder before the first copy, whose
    Continue writes the folder's marker and makes the copy on disk, sealed for the account; a Memory
    start shows no notice and keeps its copy in memory. The reset empties the folder: the next start's
    is a fresh one. Each test breaks one part of it.
  */
  const USERNAME = "member-0a1b2c3d4e5f";
  const PASSWORD = "the-members-own-password";
  const MEMBER_ID = "00000000-0000-4000-8000-0000000000a1";
  type World = {
    up: boolean;
    page: StartOutcome | null;
    documents: number;
    session: { state: "none" | "live" | "ended"; userId: string | null; mustChangePassword: boolean; label: string | null };
    kind: string;
    label: string;
    revoked: boolean;
    otherRevoked: boolean;
    loginError: string | null;
    recorded: RecordedRequest[];
    typed: Record<string, string>;
    /** The start's mode, as the shell's status names it (its copy, K17). */
    mode: "disk" | "memory";
    /** Whether the app's folder is the disk pass's BitLocker volume (K18). */
    diskPass: boolean;
    /** The web folder's notice marker (web-folder.ts): written by the notice's Continue, in a Disk start. */
    noticeShown: boolean;
    /** The copy on disk (copy-files.ts): its seal's copyId and account, or none. */
    copy: { copyId: string; account: string | null } | null;
    /** The copies made so far, for each new one's copyId. */
    made: number;
  };
  const record = (world: World, method: string, path: string, status: number | null) =>
    world.recorded.push({ method, path, requestHeaders: ["host", "user-agent"], responseHeaders: [], status, desktopAgent: true, tokenInTarget: false });
  /** The app opened at `path` (row 14): a Disk start opens its copy, made now if the folder has none. */
  const openApp = (world: World, path: string): StartOutcome => {
    if (world.mode === "disk" && world.copy === null) {
      world.made += 1;
      world.copy = { copyId: `c0ffee00-0000-4000-8000-${String(world.made).padStart(12, "0")}`, account: world.session.userId };
    }
    return outcome({ path: path === "/" ? "/overview" : path, heading: path === APP_PAGE ? "Settings" : "My profile", named: true });
  };
  /** A new document: the start's outcome for `path`, as the release build's start decides it. */
  const startAt = (world: World, path: string): StartOutcome | null => {
    world.documents += 1;
    const { session } = world;
    if (path === "/login" || session.state !== "live") return outcome({ path: "/login", heading: "Sign in", named: false });
    if (!world.up) return outcome({ path, heading: "The server is needed to continue", screen: "connectionNeeded", buttons: ["Try again", "Sign out on this PC"], named: false });
    // The start's check: the session again from the server.
    if (world.revoked) {
      record(world, "GET", "/api/desktop/session", 401);
      session.state = "ended";
      return outcome({ path: "/login", heading: "Sign in", named: false });
    }
    record(world, "GET", "/api/desktop/session", 200);
    session.label = world.label;
    if (session.mustChangePassword) return outcome({ path: "/welcome", heading: "Choose your password", named: false });
    if (world.kind === "unfinished") return outcome({ path, heading: "Finish setting up on the website", screen: "setupOnWebsite", buttons: [...SETUP_BUTTONS], named: false });
    // Row 13: a Disk start's first copy in this web folder waits for the notice.
    if (world.mode === "disk" && !world.noticeShown) return noticeAt(path);
    return openApp(world, path);
  };
  const world = (mode: "disk" | "memory" = "disk"): World => ({
    up: true,
    page: null,
    documents: 0,
    session: { state: "none", userId: null, mustChangePassword: false, label: null },
    kind: "normal",
    label: USERNAME,
    revoked: false,
    otherRevoked: false,
    loginError: null,
    recorded: [],
    typed: {},
    mode,
    diskPass: mode === "disk",
    noticeShown: false,
    copy: null,
    made: 0,
  });
  const harness = (w: World, overrides: Partial<SessionContext> = {}): SessionContext => {
    let marks = 0;
    const handle = {};
    const context: SessionContext = {
      // The app's folder emptied: the next start's web folder is a fresh one, with no copy and no notice marker.
      reset: async () => {
        w.copy = null;
        w.noticeShown = false;
        return { ok: true, refused: null, processes: { before: 0, after: 0 }, folder: { before: false, after: false }, credentials: { before: 0, deleted: 0, after: 0 }, authFailures: { cleared: 0, left: 0 } };
      },
      state: async () => ({ processes: 0, folder: false, credentials: 0, authFailures: 0 }),
      start: async () => {
        w.page = startAt(w, "/login");
      },
      login: async () => ({ path: "/login", heading: "Sign in" }),
      signInRefused: async () => ({ status: 401, signedIn: false }),
      requests: () => w.recorded.map((request) => ({ ...request })),
      plant: async () => {},
      end: async () => {},
      member: async (kind) => {
        w.kind = kind;
        const member = { id: MEMBER_ID, kind } as CheckMember;
        Object.defineProperties(member, { username: { value: USERNAME, enumerable: false }, password: { value: PASSWORD, enumerable: false } });
        return member;
      },
      signIn: async (member) => {
        if (!w.up) return { status: null, error: "the server could not be reached" };
        record(w, "POST", "/api/desktop/session", 200);
        w.session = { state: "live", userId: member.id, mustChangePassword: member.kind === "temporary", label: w.label };
        return { status: 200, error: null };
      },
      open: async (path) => (w.page = startAt(w, path)),
      now: async () => w.page,
      mark: async () => {
        marks += 1;
        if (w.page) w.page = { ...w.page, document: `mark-${marks}` };
        return `mark-${marks}`;
      },
      waitFor: async (test) => {
        for (let i = 0; i < 3; i++) {
          const value = await test();
          if (value) return value;
        }
        return null;
      },
      shownName: async () => (w.page?.named ? w.session.label : null),
      // The focus after 10 minutes: the refresh, at the server.
      comeBack: async () => {
        if (w.session.state !== "live" || !w.up) return;
        if (w.revoked) {
          record(w, "GET", "/api/desktop/session", 401);
          w.session.state = "ended";
          w.page = startAt(w, "/login");
          return;
        }
        record(w, "GET", "/api/desktop/session", 200);
        if (w.session.label !== w.label) w.page = startAt(w, w.page?.path ?? APP_PAGE);
      },
      status: async (member) => ({ state: w.session.state, member: w.session.userId === member.id, mustChangePassword: w.session.state === "live" ? w.session.mustChangePassword : null, copy: w.mode }),
      // The window's private file system: a Memory start takes it away from the window, so nothing can be read there.
      copyOnDisk: async (member) =>
        w.mode !== "disk" ? null : { directory: w.copy !== null, sealed: w.copy !== null, member: w.copy !== null && w.copy.account === member.id, copyId: w.copy?.copyId ?? null },
      inDiskPass: () => w.diskPass,
      pageRequest: async (method, path) => {
        if (method !== "POST" || path !== "/api/desktop/actions/run") return { refused: true, kind: "path", status: null };
        if (w.session.state !== "live") return { refused: true, kind: "signedOut", status: null };
        record(w, "POST", path, 200);
        return { refused: false, kind: null, status: 200 };
      },
      type: async (selector, text) => {
        w.typed[selector] = text;
      },
      click: async (selector) => {
        if (selector === '[data-testid="set-password-form"] button[type="submit"]') {
          if (!w.typed["#new-password"] || w.typed["#new-password"] !== w.typed["#new-confirm"]) return;
          // The action ends the member's other sessions; its redirect refreshes the session, then loads the start again.
          record(w, "POST", "/api/desktop/actions/run", 200);
          w.otherRevoked = true;
          w.session.mustChangePassword = false;
          record(w, "GET", "/api/desktop/session", 200);
          w.page = startAt(w, "/");
        } else if (selector === '[data-testid="login-form"] button[type="submit"]') {
          w.loginError = w.up ? null : SIGN_IN_MESSAGES.unreachable;
        } else if (selector === '[data-testid="start-tryAgain"]') {
          if (w.up && w.page?.screen === "connectionNeeded") {
            const document = w.page.document;
            w.page = { ...startAt(w, w.page.path)!, document };
          }
        } else if (selector === CONTINUE_BUTTON) {
          // The notice's Continue: the folder's marker (a Disk start's only), then the copy and the app, in the same document.
          if (w.page?.screen !== NOTICE_KIND) throw new Error("WebDriver POST /element: no such element");
          if (w.mode === "disk") w.noticeShown = true;
          const document = w.page.document;
          w.page = { ...openApp(w, w.page.path), document };
        }
      },
      text: async (selector) => {
        if (selector === '[data-testid="set-password-form"] button[type="submit"]') return w.page?.path === "/welcome" ? "Save my password" : null;
        if (selector === '[data-testid="login-error"]') return w.loginError;
        return null;
      },
      holdsMarker: async () => w.page?.named === true,
      // K2: native's sign_out answers restarting and restarts the app; the session, attached (K8), follows the new
      // process, whose start is signed out: the sign-in, in a new document.
      signOut: async () => {
        w.session = { state: "none", userId: null, mustChangePassword: false, label: null };
        w.page = startAt(w, "/login");
        return { restarting: true, problem: null, restart: { process: true, exited: true, ms: 900 }, followed: true, why: null };
      },
      remoteSignIn: async () => ({ status: 200, handle }),
      remoteAction: async (_handle, action) => {
        if (action === "changeOwnPasswordAction") w.revoked = true;
        return { status: 200, ok: true };
      },
      remoteCheck: async () => (w.otherRevoked ? 401 : 200),
      rename: async () => (w.label = "A new display name"),
      ageSessions: async () => {
        w.revoked = true;
        return 1;
      },
      halt: async () => {
        w.up = false;
      },
      resume: async () => {
        w.up = true;
      },
      ...overrides,
    };
    return context;
  };
  /** A verdict says no name, username, password, token, account id or copyId. */
  const quiet = (detail: string) => {
    for (const secret of [USERNAME, PASSWORD, "A new display name", "d1.", MEMBER_ID, "c0ffee00"]) expect(detail).not.toContain(secret);
  };
  /** A Disk start's notice, as a passing check says it. */
  const NOTICE_ONCE = "a Disk start: the encryption notice showed once, before the first copy, and its Continue opened the app";
  /** The checks that open the app, each from a reset (a fresh web folder); LM11's start stops at setupOnWebsite. */
  const OPENING = [
    ["LM6", lm6],
    ["LM7", lm7],
    ["LM8", lm8],
    ["LM10", lm10],
    ["LM18", lm18],
  ] as const;

  it("each check that opens the app fails a Disk start whose fresh web folder opens it with no encryption notice before the first copy", async () => {
    for (const [id, check] of OPENING) {
      const w = world();
      const base = harness(w);
      // The folder's marker outlived the reset: a fresh web folder that is not.
      const verdict = await check(
        harness(w, {
          reset: async () => {
            const done = await base.reset();
            w.noticeShown = true;
            return done;
          },
        }),
      );
      expect(verdict.status, id).toBe("fail");
      expect(verdict.detail, id).toMatch(/a Disk start in a fresh web folder opened the app with no encryption notice before the first copy/);
      quiet(verdict.detail);
    }
  });

  it("each check that opens the app fails the notice in a Memory start, and every check fails a Memory start in the disk pass", async () => {
    for (const [id, check] of OPENING) {
      // The shell's status names Memory, but the page draws a Disk start's notice.
      const w = world();
      w.diskPass = false;
      const base = harness(w);
      const verdict = await check(harness(w, { status: async (member) => ({ ...(await base.status(member)), copy: "memory" }) }));
      expect(verdict.status, id).toBe("fail");
      expect(verdict.detail, id).toMatch(/the encryption notice showed in a Memory start/);
    }
    for (const [id, check] of [...OPENING, ["LM11", lm11] as const]) {
      // The disk pass's volume at the app's folder, and still a Memory start: the copy's part cannot be checked, and the check says so.
      const w = world("memory");
      w.diskPass = true;
      const verdict = await check(harness(w));
      expect(verdict.status, id).toBe("fail");
      expect(verdict.detail, id).toBe('the disk pass\'s start is not a Disk start: the shell\'s status names its copy "memory"');
      // A status that names no copy at all is read as the page reads it: a Memory start.
      const unnamed = world();
      const unnamedBase = harness(unnamed);
      const none = await check(harness(unnamed, { status: async (member) => ({ ...(await unnamedBase.status(member)), copy: null }) }));
      expect(none.status, id).toBe("fail");
      expect(none.detail, id).toBe("the disk pass's start is not a Disk start: the shell's status names no copy");
    }
  });

  it("LM6: passes when the focus refresh reloads the page with the new name, and the shell refuses every ask for the session's endpoints, sending none", async () => {
    // A Disk start (the disk pass): the notice once, pressed through, and not again at the reload, in the same folder.
    const disk = world();
    const verdict = await lm6(harness(disk));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toMatch(/12 asks/);
    expect(verdict.detail).toContain(`${NOTICE_ONCE}; not again at the reload, in the same web folder`);
    expect(disk.noticeShown).toBe(true);
    quiet(verdict.detail);
    // A Memory start (no disk pass): no notice.
    const memory = world("memory");
    const inMemory = await lm6(harness(memory));
    expect(inMemory.status, inMemory.detail).toBe("pass");
    expect(inMemory.detail).toContain("a Memory start: no encryption notice");
    expect(memory.copy).toBeNull();
    quiet(inMemory.detail);
  });

  it("LM6: fails when the name does not show, when a refresh is not answered, or when an ask for the session's endpoints is answered or sent", async () => {
    expect((await lm6(harness(world(), { comeBack: async () => {} }))).status, "no refresh").toBe("fail");
    const answered = world();
    const leaky = harness(answered);
    const sent = harness(answered, {
      pageRequest: async (method, path) => {
        if (path === "/api/desktop/session/") {
          record(answered, method, path, 401);
          return { refused: false, kind: null, status: 401 };
        }
        return leaky.pageRequest(method, path);
      },
    });
    const verdict = await lm6(sent);
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toMatch(/refused 10 of the 12/);
    expect(verdict.detail).toMatch(/2 of those asks reached the server/);
    quiet(verdict.detail);
    // A refusal of another kind (the shell's method refusal, say) is not the page's path refusal.
    const other = world();
    const otherKind = harness(other, { pageRequest: async () => ({ refused: true, kind: "signedOut", status: null }) });
    expect((await lm6(otherKind)).status).toBe("fail");
  });

  it("LM6: fails when the reload shows the notice again, in the web folder where it showed", async () => {
    const w = world();
    const base = harness(w);
    // The folder's marker lost before the reload.
    const verdict = await lm6(
      harness(w, {
        comeBack: async () => {
          w.noticeShown = false;
          await base.comeBack();
        },
      }),
    );
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toMatch(/^at the reload, the encryption notice showed again, in a web folder where it had shown/);
    quiet(verdict.detail);
  });

  it("LM7: passes when the second session's password change makes the app's next call a 401: ended, /login with nothing of the member, the page's next call refused as signed out with nothing sent; in a Disk start the copy kept, hidden", async () => {
    const disk = world();
    const verdict = await lm7(harness(disk));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain(NOTICE_ONCE);
    expect(verdict.detail).toContain("no member marker in the document at /login");
    expect(verdict.detail).toContain("the copy kept, hidden: the same copy, sealed for the member, still on disk");
    expect(verdict.detail).not.toMatch(/8ab|Memory/);
    expect(disk.copy).not.toBeNull();
    quiet(verdict.detail);
    const memory = await lm7(harness(world("memory")));
    expect(memory.status, memory.detail).toBe("pass");
    expect(memory.detail).toContain("a Memory start: no encryption notice; it keeps its copy in memory only, so the copy kept hidden on disk is a Disk start's (the disk pass, K18)");
    quiet(memory.detail);
  });

  it("LM7: fails when the change ends nothing, or when the shell still sends the page's calls after the 401", async () => {
    expect((await lm7(harness(world(), { remoteAction: async () => ({ status: 200, ok: true }) }))).status, "nothing ended").toBe("fail");
    expect((await lm7(harness(world(), { remoteSignIn: async () => ({ status: 401, handle: null }) }))).status, "no second session").toBe("fail");
    const w = world();
    const base = harness(w);
    const sends = harness(w, {
      pageRequest: async (method, path) => {
        if (path === "/api/desktop/actions/run") {
          record(w, method, path, 401);
          return { refused: false, kind: null, status: 401 };
        }
        return base.pageRequest(method, path);
      },
    });
    const verdict = await lm7(sends);
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toMatch(/not as signed out/);
    expect(verdict.detail).toMatch(/reached the server/);
  });

  /** The ways a session's end could lose the copy it is to keep, hidden (ADR 0006): deleted, replaced, or sealed for none. */
  const LOSSES = [
    ["deleted", (w: World) => (w.copy = null), "none"],
    ["replaced", (w: World) => (w.copy = { copyId: "c0ffee00-0000-4000-8000-0000000000ff", account: w.session.userId }), "another copy, sealed for the member"],
    ["sealed for none", (w: World) => (w.copy = { ...w.copy!, account: null }), "a copy sealed for another account, or for none"],
  ] as const;

  it("LM7 and LM8: fail when the session's end deletes, replaces or reseals the copy, or /login holds a marker of the member", async () => {
    for (const [what, lose, said] of LOSSES) {
      const seven = world();
      const sevenBase = harness(seven);
      const lm7Lost = await lm7(
        harness(seven, {
          comeBack: async () => {
            await sevenBase.comeBack();
            lose(seven);
          },
        }),
      );
      expect(lm7Lost.status, `LM7: ${what}`).toBe("fail");
      expect(lm7Lost.detail, `LM7: ${what}`).toBe(`after the session ended, the copy on disk is ${said}, not the same copy sealed for the member`);
      const eight = world();
      const eightBase = harness(eight);
      const lm8Lost = await lm8(
        harness(eight, {
          comeBack: async () => {
            await eightBase.comeBack();
            lose(eight);
          },
        }),
      );
      expect(lm8Lost.status, `LM8: ${what}`).toBe("fail");
      expect(lm8Lost.detail, `LM8: ${what}`).toBe(`after the session ended, the copy on disk is ${said}, not the same copy sealed for the member`);
    }
    for (const [id, check] of [
      ["LM7", lm7],
      ["LM8", lm8],
    ] as const) {
      const marked = world();
      const base = harness(marked);
      const shows = await check(harness(marked, { holdsMarker: async (member) => marked.page?.path === "/login" || (await base.holdsMarker(member)) }));
      expect(shows.status, id).toBe("fail");
      expect(shows.detail, id).toMatch(/\/login holds a marker of the member/);
      // The Disk start's copy was never made for the member: there is nothing to keep.
      const unsealed = world();
      const unsealedBase = harness(unsealed);
      const never = await check(
        harness(unsealed, {
          click: async (selector) => {
            await unsealedBase.click(selector);
            if (selector === CONTINUE_BUTTON) unsealed.copy = null;
          },
        }),
      );
      expect(never.status, id).toBe("fail");
      expect(never.detail, id).toBe("the Disk start opened the app, but the copy on disk is none, not a copy sealed for the member");
    }
  });

  it("LM8: passes when the session moved back 24 hours is refused at the next call, the copy kept in a Disk start; fails when the SQL moved no row or the session stays live", async () => {
    const verdict = await lm8(harness(world()));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain(NOTICE_ONCE);
    expect(verdict.detail).toContain("the copy kept, hidden: the same copy, sealed for the member, still on disk");
    quiet(verdict.detail);
    const memory = await lm8(harness(world("memory")));
    expect(memory.status, memory.detail).toBe("pass");
    expect(memory.detail).toContain("the copy kept hidden on disk is a Disk start's (the disk pass, K18)");
    expect((await lm8(harness(world(), { ageSessions: async () => 0 }))).status).toBe("fail");
    const stays = await lm8(harness(world(), { ageSessions: async () => 1 }));
    expect(stays.status).toBe("fail");
    expect(stays.detail).toMatch(/no 401/);
    expect(stays.detail).toMatch(/not ended/);
  });

  it("LM10: passes when /welcome shows alone, the permanent password refreshes the session before the new start, the app opens, the other session ends and this one stays; in a Disk start no copy at /welcome, then the notice, and the copy its Continue made", async () => {
    const disk = world();
    const verdict = await lm10(harness(disk));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toMatch(/at \/overview/);
    expect(verdict.detail).toContain("a Disk start: no copy on disk at /welcome; the encryption notice at the start after the password, before the first copy, and its Continue made the copy, sealed for the member, and opened the app");
    expect(disk.copy?.account).toBe(MEMBER_ID);
    quiet(verdict.detail);
    const memory = world("memory");
    const inMemory = await lm10(harness(memory));
    expect(inMemory.status, inMemory.detail).toBe("pass");
    expect(inMemory.detail).toContain("a Memory start: no encryption notice; it keeps its copy in memory only, so no copy at /welcome and the copy made after are a Disk start's (the disk pass, K18)");
    quiet(inMemory.detail);
  });

  it("LM10: fails without the refresh after the action call, when the other session lives on, or when the app does not open", async () => {
    // The redirect loaded the start again with no refresh first.
    const w = world();
    const base = harness(w);
    const noRefresh = harness(w, {
      click: async (selector) => {
        if (selector !== '[data-testid="set-password-form"] button[type="submit"]') return base.click(selector);
        record(w, "POST", "/api/desktop/actions/run", 200);
        w.otherRevoked = true;
        w.session.mustChangePassword = false;
        w.documents += 1;
        w.page = outcome({ path: "/overview", heading: "My profile", named: true });
      },
    });
    const verdict = await lm10(noRefresh);
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toMatch(/no session check the server answered followed the action call/);
    // The other session still live.
    expect((await lm10(harness(world(), { remoteCheck: async () => 200 }))).status).toBe("fail");
    // The form's action did nothing: still /welcome.
    const still = await lm10(harness(world(), { click: async () => {} }));
    expect(still.status).toBe("fail");
    expect(still.detail).toMatch(/the app did not open in a new document within 30 s \(at \/welcome/);
    // The start opened the app, not /welcome.
    const opened = world();
    const open = harness(opened);
    expect((await lm10(harness(opened, { signIn: async (member) => ({ ...(await open.signIn({ ...member, kind: "normal" } as CheckMember)) }) }))).status).toBe("fail");
  });

  it("LM10: fails a copy on disk at /welcome, and a Continue that opens the app with no copy made for the member", async () => {
    const early = world();
    const earlyBase = harness(early);
    const made = await lm10(
      harness(early, {
        open: async (path) => {
          const shown = await earlyBase.open(path);
          if (shown?.path === "/welcome") early.copy = { copyId: "c0ffee00-0000-4000-8000-0000000000ee", account: MEMBER_ID };
          return shown;
        },
      }),
    );
    expect(made.status).toBe("fail");
    expect(made.detail).toBe("at /welcome the copy on disk is a copy sealed for the member, not none");
    const none = world();
    const noneBase = harness(none);
    const empty = await lm10(
      harness(none, {
        click: async (selector) => {
          await noneBase.click(selector);
          if (selector === CONTINUE_BUTTON) none.copy = null;
        },
      }),
    );
    expect(empty.status).toBe("fail");
    expect(empty.detail).toBe("once the app opened, the copy on disk is none, not a copy sealed for the member");
  });

  it("LM11: passes on setupOnWebsite with its three buttons and nothing of the app, with no copy on disk in a Disk start; fails on any other screen, order or an open app", async () => {
    const verdict = await lm11(harness(world()));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(verdict.detail).toContain("a Disk start: no encryption notice (setup comes first), and no copy on disk");
    quiet(verdict.detail);
    const memory = await lm11(harness(world("memory")));
    expect(memory.status, memory.detail).toBe("pass");
    expect(memory.detail).toContain("a Memory start: no encryption notice; it keeps any copy in memory only, so no copy on disk is a Disk start's (the disk pass, K18)");
    const reordered = world();
    const base = harness(reordered);
    const swapped = harness(reordered, { open: async (path) => ((reordered.page = { ...(await base.open(path))!, buttons: ["Continue", "Open the website", "Sign out on this PC"] })) });
    expect((await lm11(swapped)).status).toBe("fail");
    const named = world();
    const namedBase = harness(named);
    expect((await lm11(harness(named, { open: async (path) => ((named.page = { ...(await namedBase.open(path))!, named: true })) }))).status).toBe("fail");
    const opened = world();
    const openedBase = harness(opened);
    expect((await lm11(harness(opened, { member: async () => openedBase.member("normal") }))).status).toBe("fail");
  });

  it("LM11: fails a copy on disk beside setupOnWebsite", async () => {
    const w = world();
    const base = harness(w);
    const verdict = await lm11(
      harness(w, {
        open: async (path) => {
          const shown = await base.open(path);
          w.copy = { copyId: "c0ffee00-0000-4000-8000-0000000000dd", account: MEMBER_ID };
          return shown;
        },
      }),
    );
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toBe("beside setupOnWebsite the copy on disk is a copy sealed for the member, not none");
  });

  it("LM18: passes when the stopped server gives connectionNeeded with no marker, Try again opens the page with no new sign-in, the sign-out answers restarting and a new process comes within 15 s, signed out with the server still stopped, whose sign-in shows the connection message; in a Disk start the copy untouched", async () => {
    const w = world();
    const verdict = await lm18(harness(w));
    expect(verdict.status, verdict.detail).toBe("pass");
    expect(w.up).toBe(true);
    expect(verdict.detail).toContain(
      "stopped again: the sign-out answered restarting; a new process after 900 ms, the old one exited (K2); the next process signed out (state none), the server still stopped; its sign-in form showed the connection message",
    );
    expect(verdict.detail).toContain(NOTICE_ONCE);
    expect(verdict.detail).toContain("the copy untouched: the same copy, sealed for the member, with the server stopped and once the page opened again; no notice again");
    quiet(verdict.detail);
    const memory = world("memory");
    const inMemory = await lm18(harness(memory));
    expect(inMemory.status, inMemory.detail).toBe("pass");
    expect(inMemory.detail).toContain("a Memory start: no encryption notice; it keeps its copy in memory only, so the copy untouched on disk is a Disk start's (the disk pass, K18)");
    expect(memory.up).toBe(true);
    quiet(inMemory.detail);
  });

  it("LM18: fails when the start opens the page without the server, shows a marker, signs in again, or the form says something else; the server is back after it either way", async () => {
    // The page opened with the server stopped (a start that skipped its check).
    const opens = world();
    const opensBase = harness(opens);
    const skipped = await lm18(
      harness(opens, {
        open: async (path) => {
          if (opens.up || path === "/login") return opensBase.open(path);
          opens.documents += 1;
          return (opens.page = outcome({ path }));
        },
      }),
    );
    expect(skipped.status).toBe("fail");
    expect(skipped.detail).toMatch(/did not show connectionNeeded/);
    expect(skipped.detail).toMatch(/holds a marker/);
    expect(opens.up).toBe(true);
    // A sign-in request after the stop.
    const again = world();
    const signsIn = harness(again, {
      resume: async () => {
        again.up = true;
        record(again, "POST", "/api/desktop/session", 200);
      },
    });
    expect((await lm18(signsIn)).detail).toMatch(/1 sign-in request\(s\) since the server stopped/);
    // Another message in the form.
    const other = world();
    const otherBase = harness(other);
    const says = await lm18(harness(other, { text: async (selector) => (selector === '[data-testid="login-error"]' ? SIGN_IN_MESSAGES.noAnswer : otherBase.text(selector)) }));
    expect(says.status).toBe("fail");
    expect(says.detail).toMatch(/something other than the connection message/);
    // A failure on the way leaves the server running.
    const thrown = world();
    await expect(lm18(harness(thrown, { open: async () => Promise.reject(new Error("WebDriver went away")) }))).rejects.toThrow(/went away/);
    expect(thrown.up).toBe(true);
  });

  it("LM18: fails when the sign-out with the server stopped does not answer restarting, brings no new process within 15 s or leaves the old one running, or when the next process is not signed out (K2)", async () => {
    const signedOut = { state: "none" as const, userId: null, mustChangePassword: false, label: null };
    const cases: Array<[string, Awaited<ReturnType<SessionContext["signOut"]>>, RegExp]> = [
      ["restarting false", { restarting: false, problem: null, restart: null, followed: false, why: "no restart was asked" }, /with the server stopped, the sign-out answered restarting false/],
      ["an error", { restarting: null, problem: "credentialStore", restart: null, followed: false, why: "no restart was asked" }, /with the server stopped, the sign-out answered nothing \(credentialStore\)/],
      ["no new process", { restarting: true, problem: null, restart: { process: false, exited: false, ms: 15_000 }, followed: false, why: "no new process came within 15 s" }, /with the server stopped, the sign-out's restart: no new process within 15 s/],
      ["the old one running", { restarting: true, problem: null, restart: { process: true, exited: false, ms: 900 }, followed: true, why: null }, /with the server stopped, the sign-out's restart: a new process after 900 ms, the old one STILL RUNNING/],
    ];
    for (const [what, answer, said] of cases) {
      const w = world();
      const verdict = await lm18(
        harness(w, {
          signOut: async () => {
            if (answer.restarting === true) w.session = { ...signedOut };
            return answer;
          },
        }),
      );
      expect(verdict.status, what).toBe("fail");
      expect(verdict.detail, what).toMatch(said);
      expect(w.up, what).toBe(true);
      quiet(verdict.detail);
    }
    // The next process still signed in: the record outlived the sign-out.
    const kept = world();
    const verdict = await lm18(harness(kept, { signOut: async () => ({ restarting: true, problem: null, restart: { process: true, exited: true, ms: 900 }, followed: true, why: null }) }));
    expect(verdict.status).toBe("fail");
    expect(verdict.detail).toMatch(/with the server stopped, the next process's session is live, not none/);
    expect(kept.up).toBe(true);
  });

  it("LM18: a restart it cannot follow (tauri-driver's launch mode) is a skip with its reason, never a pass: what it checked is said, and what it could not", async () => {
    const w = world();
    const why = "launch mode: tauri-driver cannot attach to the process a restart starts";
    const verdict = await lm18(
      harness(w, {
        signOut: async () => {
          w.session = { state: "none", userId: null, mustChangePassword: false, label: null };
          return { restarting: true, problem: null, restart: { process: true, exited: true, ms: 900 }, followed: false, why };
        },
      }),
    );
    expect(verdict.status).toBe("skip");
    expect(verdict.detail).toContain(`the next process not followed (${why}): its session and its sign-in form not checked`);
    expect(verdict.detail).toContain("stopped again: the sign-out answered restarting; a new process after 900 ms, the old one exited (K2)");
    expect(verdict.detail).toContain("with the server stopped: connectionNeeded, no member marker in the document");
    expect(w.up).toBe(true);
    quiet(verdict.detail);
    // A problem before it still fails the check.
    const other = world();
    const otherBase = harness(other);
    const failed = await lm18(
      harness(other, {
        signOut: async () => ({ ...(await otherBase.signOut()), followed: false, why }),
        resume: async () => {
          await otherBase.resume();
          record(other, "POST", "/api/desktop/session", 200);
        },
      }),
    );
    expect(failed.status).toBe("fail");
  });

  it("LM18's name says the sign-out's restart (K2) and what the next process shows", () => {
    expect(LOCAL_CHECKS.lm18!.name).toContain("stopped again, the sign-out answers restarting and a new process comes within 15 s, the old one gone (K2); the next process is signed out, the server still stopped, and its sign-in form shows the connection message");
  });

  it("LM18's sign-out in native-check.mjs's harness follows the restart where it can: on Windows as the identity checks do (changes.signOut, then attach); with tauri-driver it ends the new process and says why", () => {
    const nativeCheck = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "native-check.mjs"), "utf8");
    const from = nativeCheck.indexOf("const sessionContext = {");
    const signOut = nativeCheck.slice(nativeCheck.indexOf("    signOut: async () => {", from), nativeCheck.indexOf("    remoteSignIn: async (member) => {", from));
    expect(signOut).toContain("if (windows) {");
    expect(signOut).toContain("const out = await changes.signOut();");
    expect(signOut).toContain("const attached = await changes.attach();");
    expect(signOut).toContain("const restart = restarting === true ? await awaitRestart(before) : null;");
    expect(signOut).toContain("if (restart) await endRestarted(restart);");
    expect(signOut).toContain("why: LAUNCH_MODE_RESTART");
    expect(nativeCheck).toContain('const LAUNCH_MODE_RESTART = "launch mode: tauri-driver started this app and cannot attach to the process its restart starts (K8 is Windows\' attach mode)";');
  });

  it("LM18: fails when the stopped server's start loses the copy, when the page opens again on another copy, or when the notice shows again", async () => {
    for (const [what, lose, said] of LOSSES) {
      // Lost while the server is stopped: seen in the connectionNeeded document, and again once the page opened (on a copy made anew).
      const w = world();
      const base = harness(w);
      const verdict = await lm18(
        harness(w, {
          halt: async () => {
            await base.halt();
            if (w.session.state === "live") lose(w);
          },
        }),
      );
      expect(verdict.status, what).toBe("fail");
      expect(verdict.detail, what).toContain(`with the server stopped, the copy on disk is ${said}, not the same copy sealed for the member`);
      expect(w.up).toBe(true);
      quiet(verdict.detail);
    }
    // Untouched while stopped, then opened again on a copy made anew.
    const anew = world();
    const anewBase = harness(anew);
    const remade = await lm18(
      harness(anew, {
        resume: async () => {
          await anewBase.resume();
          anew.copy = null;
        },
      }),
    );
    expect(remade.status).toBe("fail");
    expect(remade.detail).toBe("with the server back, the page opened on a copy on disk that is another copy, sealed for the member, not the same copy sealed for the member");
    // The notice again once the server is back, in the folder where it showed.
    const marker = world();
    const markerBase = harness(marker);
    const shown = await lm18(
      harness(marker, {
        resume: async () => {
          await markerBase.resume();
          marker.noticeShown = false;
        },
      }),
    );
    expect(shown.status).toBe("fail");
    expect(shown.detail).toMatch(/^with the server back, the encryption notice showed again, in a web folder where it had shown/);
    expect(marker.up).toBe(true);
  });
});

/*
  8w's sign-in rows (LM1-LM5, LM9, LM12, LM20) against stand-ins: LM1, LM2 and LM20 against a signed-out
  app (SessionContext) whose server refuses a wrong password with its sentence and throttles after 8;
  LM3, LM4, LM5, LM9 and LM12 against 8p's model of the shell (identityWorld) with what they read
  added: the start's notice and the copy on disk, the attempt asked again, the server's rows, the
  token's places, the picture and the refusals. Each passes against its stand-in, and fails when the
  stand-in breaks the rule the row is there for; each verdict says no username, password, token,
  member id or copyId.
*/
/** A desktop token's shape (d1. and 43 base64url characters), made here: never a real token. */
const TOKEN_SHAPE = `d1.${"Ab9_-".repeat(9).slice(0, 43)}`;
const COPY_ONE = "c0ffee00-0000-4000-8000-000000000001";
const COPY_TWO = "c0ffee00-0000-4000-8000-000000000002";
const signInPage = (overrides: Partial<StartOutcome> = {}): StartOutcome => ({ path: "/login", heading: "Sign in", screen: null, buttons: [], stop: null, alert: null, failed: false, named: false, document: null, ...overrides });
const signInRequest = (status: number | null, overrides: Partial<RecordedRequest> = {}): RecordedRequest => ({
  method: "POST",
  path: "/api/desktop/session",
  requestHeaders: ["host", "content-type", "user-agent"],
  responseHeaders: status === 429 ? ["content-type", "retry-after"] : ["content-type"],
  status,
  desktopAgent: true,
  tokenInTarget: false,
  ...overrides,
});
const machineState = (credentials: number, authFailures = 0) => ({ processes: 1, folder: true, credentials, authFailures });
const copyOf = (copyId: string | null, member = true): CopyOnDisk => (copyId === null ? { directory: false, sealed: false, member: false, copyId: null } : { directory: true, sealed: true, member, copyId });
const appPage = (path = "/overview"): PageSeen => ({ path, screen: null });
const claimedBy = (owner: string | null, folder = "f1"): WebState => ({ folder, owner, notice: null });
const resetDone = (): ResetResult => ({ ok: true, refused: null, processes: { before: 0, after: 0 }, folder: { before: false, after: false }, credentials: { before: 0, deleted: 0, after: 0 }, authFailures: { cleared: 0, left: 0 } });
/** A verdict says no username, password, token, member id or copyId. */
const saysNothingOfTheMember = (detail: string) => {
  for (const secret of ["member-5e1f0a2b3c4d", "a-password-of-the-member", "d1.", "00000000-0000-4000-8000-0000000000b2", "c0ffee00"]) expect(detail).not.toContain(secret);
};

interface SignedOutFaults {
  /** Where the start and "/" land (the gate not applied). */
  landAt?: string;
  /** The frame's brand text. */
  name?: string | null;
  /** A copy on disk in the fresh folder. */
  copy?: boolean;
  /** A refused sign-in stores a credential. */
  stores?: boolean;
  /** The form shows another text for a refusal. */
  otherText?: boolean;
  /** The throttle never refuses. */
  noThrottle?: boolean;
  /** The sign-in carries a cookie. */
  cookie?: boolean;
  /** The throttle's refusal has no Retry-After. */
  noRetryAfter?: boolean;
  /** Every reset clears the throttle's rows, asked to keep them or not. */
  clearsAlways?: boolean;
  mode?: "disk" | "memory";
  diskPass?: boolean;
  reset?: ResetResult;
}

/** A signed-out app and its server (sign-in.ts, throttle.ts), for LM1, LM2 and LM20. */
function signedOutWorld(faults: SignedOutFaults = {}) {
  const mode = faults.mode ?? "disk";
  const w = { recorded: [] as RecordedRequest[], failures: 0, rows: 0, credentials: 0, page: null as StartOutcome | null, typed: {} as Record<string, string>, alert: null as string | null, started: false, resets: [] as boolean[] };
  const at = (path: string) => (w.page = signInPage(path === "/login" ? {} : { path, heading: "The team" }));
  const context: Partial<SessionContext> = {
    reset: async ({ keepAuthFailures = false } = {}) => {
      w.resets.push(keepAuthFailures);
      if (faults.reset) return faults.reset;
      const cleared = keepAuthFailures && !faults.clearsAlways ? null : { cleared: w.rows, left: 0 };
      if (cleared) w.rows = 0;
      w.credentials = 0;
      return { ...resetDone(), authFailures: cleared };
    },
    state: async () => ({ processes: w.started ? 1 : 0, folder: w.started, credentials: w.credentials, authFailures: w.rows }),
    start: async () => {
      w.started = true;
      at(faults.landAt ?? "/login");
    },
    end: async () => {},
    requests: () => w.recorded.map((request) => ({ ...request, requestHeaders: [...request.requestHeaders], responseHeaders: [...request.responseHeaders] })),
    member: async (kind) => {
      const member = { id: "00000000-0000-4000-8000-0000000000b2", kind } as CheckMember;
      Object.defineProperties(member, { username: { value: "member-5e1f0a2b3c4d", enumerable: false }, password: { value: "a-password-of-the-member", enumerable: false } });
      return member;
    },
    open: async (path) => at(path === "/" ? (faults.landAt ?? "/login") : path),
    now: async () => w.page,
    waitFor: async (test) => {
      for (let i = 0; i < 3; i += 1) {
        const value = await test();
        if (value) return value;
      }
      return null;
    },
    status: async () => ({ state: "none", member: false, mustChangePassword: null, copy: mode }),
    copyOnDisk: async () => (mode !== "disk" ? null : faults.copy ? { directory: true, sealed: true, member: false, copyId: COPY_ONE } : { directory: false, sealed: false, member: false, copyId: null }),
    inDiskPass: () => faults.diskPass ?? mode === "disk",
    type: async (selector, text) => {
      w.typed[selector] = text;
    },
    // The form's submit: the shell's sign_in, then the server's throttle (its claim first) and the password's check.
    click: async (selector) => {
      if (selector !== LOGIN_SUBMIT || w.page?.path !== "/login") throw new Error("WebDriver POST /element: no such element");
      if (w.typed["#username"] !== "member-5e1f0a2b3c4d" || !w.typed["#password"]) return;
      const headers = ["host", "content-type", "user-agent", ...(faults.cookie ? ["cookie"] : [])];
      if (!faults.noThrottle && w.failures >= THROTTLE_AFTER) {
        w.recorded.push(signInRequest(429, { requestHeaders: headers, responseHeaders: faults.noRetryAfter ? ["content-type"] : ["content-type", "retry-after"] }));
        w.alert = tooManyAttempts(14 * 60 + 10);
      } else {
        w.failures += 1;
        w.rows += 2;
        w.recorded.push(signInRequest(401, { requestHeaders: headers }));
        w.alert = faults.otherText ? "Something went wrong." : GENERIC_REFUSAL;
      }
      if (faults.stores) w.credentials += 1;
      w.typed["#password"] = "";
    },
    text: async (selector) => {
      if (selector === LOGIN_SUBMIT) return w.page?.path === "/login" ? SUBMIT_IDLE : null;
      if (selector === LOGIN_ALERT) return w.alert;
      if (selector === BRAND_NAME) return faults.name === undefined ? "UNIIVERSE" : faults.name;
      return null;
    },
  };
  return { context: context as SessionContext, w };
}

interface SignInFaults extends Faults {
  mode?: "disk" | "memory";
  diskPass?: boolean;
  /** The page's reply to the sign-in holds the token. */
  tokenToPage?: boolean;
  /** The copy is made at the sign-in, before the notice's Continue. */
  copyBeforeNotice?: boolean;
  /** Each start that opens the app makes a new copy (another copyId). */
  newCopy?: boolean;
  /** A token's shape in the page's local storage, in a file, in the server's output. */
  pageToken?: boolean;
  fileToken?: boolean;
  serverToken?: boolean;
  /** Every request carries this header too. */
  extraHeader?: string;
  /** The picture's fetch goes without its bearer. */
  pictureWithoutBearer?: boolean;
  /** The SQL deactivation writes a note. */
  note?: boolean;
  /** The refusal's end check ends the account (it deletes), as account-ended would. */
  endDeletes?: boolean;
  /** A refusal starts no end check. */
  noEndCheck?: boolean;
}

/** 8p's model (identityWorld) with what 8w's sign-in rows read added (SignInContext). */
function signInWorld(faults: SignInFaults = {}) {
  const { context: base, w } = identityWorld(faults);
  const mode = faults.mode ?? "disk";
  const s = {
    page: { path: "/login", screen: null } as PageSeen,
    /** The web folders where the notice showed, and the copy on disk in each. */
    shown: new Set<string>(),
    copies: new Map<string, { copyId: string; account: string }>(),
    made: 0,
    inactive: new Set<string>(["inactive"]),
    attempts: new Set<string>(),
    alert: null as string | null,
  };
  const folder = () => w.web!.folder;
  const makeCopy = (who: string) => {
    s.made += 1;
    s.copies.set(folder(), { copyId: `c0ffee00-0000-4000-8000-${String(s.made).padStart(12, "0")}`, account: who });
  };
  /** The start's page for the record as it stands: a Disk start's notice before the folder's first copy, then the app (decideStart's rows 13 and 14). */
  const startPage = () => {
    if (!w.record?.live) s.page = { path: "/login", screen: null };
    else if (mode === "disk" && !faults.noNotice && !s.shown.has(folder())) s.page = { path: "/", screen: NOTICE_SCREEN };
    else {
      if (mode === "disk" && (!s.copies.has(folder()) || faults.newCopy)) makeCopy(w.record.who);
      s.page = appPage();
    }
  };
  const bearer = (method: string, path: string, status: number | null) =>
    w.requests.push({ method, path, requestHeaders: ["authorization", "user-agent"], responseHeaders: [], status, desktopAgent: true, tokenInTarget: false });
  /** The server's refusal (an inactive account), then the refusal's end check (commands.rs, Trigger::Refused): only with an ended record's token. */
  const refuse = () => {
    w.requests.push(signInRequest(401, { requestHeaders: ["user-agent"], responseHeaders: [] }));
    s.alert = GENERIC_REFUSAL;
    if (w.record && !w.record.live && !faults.noEndCheck) {
      bearer("GET", "/api/desktop/session", 401);
      if (faults.endDeletes) {
        w.record = null;
        w.kept = false;
        w.web = { folder: `${folder()}-ended`, owner: null, notice: "accountEnded" };
        w.folders.add(w.web.folder);
      }
    }
    return { status: null, kind: "alert", restarting: false, restart: null };
  };
  const context: SignInContext = {
    ...base,
    launch: async (options) => {
      const launched = await base.launch(options);
      startPage();
      return launched;
    },
    signIn: async (who, options = {}) => {
      s.alert = null;
      if (s.inactive.has(who)) return refuse();
      if (options.attempt) s.attempts.add(options.attempt);
      const answer = await base.signIn(who, options);
      if (faults.copyBeforeNotice && mode === "disk" && !s.copies.has(folder())) makeCopy(who);
      if (answer.status === 200 && !answer.restarting) startPage();
      return answer;
    },
    notice: async () => {
      if (s.page.screen !== NOTICE_SCREEN) return { shown: false, screen: s.page.screen };
      s.shown.add(folder());
      startPage();
      return { shown: true, screen: null };
    },
    page: async () => ({ ...s.page }),
    press: async (action) => {
      if (s.page.screen !== NOTICE_SCREEN) return (s.page = await base.press(action));
      s.shown.add(folder());
      startPage();
      return { ...s.page };
    },
    call: async () => {
      const answer = await base.call();
      bearer("POST", "/api/desktop/actions/run", answer.status);
      if (answer.status === 401) startPage();
      return answer;
    },
    inDiskPass: () => faults.diskPass ?? mode === "disk",
    mode: async () => mode,
    copy: async (who) => {
      if (mode !== "disk") return null;
      const copy = s.copies.get(folder());
      return copy ? { directory: true, sealed: true, member: copy.account === who, copyId: copy.copyId } : { directory: false, sealed: false, member: false, copyId: null };
    },
    replay: async (attempt) => (s.attempts.has(attempt) ? { status: 200, restarting: false, tokens: faults.tokenToPage ? ["utf8"] : [], sent: 0 } : { status: 400, restarting: false, tokens: [], sent: 1 }),
    statusRead: async (who) => ({ snapshot: w.record?.live ? w.record.who === who : null, tokens: [] }),
    sessions: async (who) => {
      const rows = w.rows.get(who) ?? 0;
      return { rows, desktop: rows, agent: rows };
    },
    alert: async () => s.alert,
    credentialCount: async () => (w.kept ? 1 : 0) + w.pending.length,
    pageTokens: async () => PAGE_PLACES.map((place, index) => ({ place, forms: faults.pageToken && index === 0 ? ["utf8"] : [] })),
    fileTokens: async () => ({ files: 120, older: 4, unreadable: 0, codes: {}, holding: faults.fileToken ? 1 : 0, found: faults.fileToken ? [{ encoding: "utf16le", place: "the app's folder", files: 1 }] : [], unfinished: false }),
    serverTokens: () => (faults.serverToken ? ["utf8"] : []),
    picture: async (who) => {
      w.requests.push({ method: "GET", path: `/api/desktop/images/avatars/${who}`, requestHeaders: faults.pictureWithoutBearer ? ["user-agent"] : ["authorization", "user-agent"], responseHeaders: [], status: 200, desktopAgent: true, tokenInTarget: false });
      return { loaded: true, ms: 40 };
    },
    requests: () => w.requests.map((request) => ({ ...request, requestHeaders: [...request.requestHeaders, ...(faults.extraHeader ? [faults.extraHeader] : [])] })),
    deactivate: async (who) => {
      // By SQL: the account inactive, so its token gets 401 signed-out (no note: K3's interim); the model's 401 for a token with no live row.
      s.inactive.add(who);
      w.rows.set(who, 0);
      return { done: true, notes: faults.note ? 1 : 0 };
    },
    waitFor: async (test) => {
      for (let i = 0; i < 3; i += 1) {
        const value = await test();
        if (value) return value;
      }
      return null;
    },
    sleep: async () => {},
  };
  return { context, w, s };
}

describe("8w's sign-in rows (LM1-LM5, LM9, LM12, LM20)", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const source = (path: string) => readFileSync(join(here, path), "utf8");

  it("names each row by its id and its sources, LM1-LM12 in step A and LM20 last of step B", () => {
    const rows: Record<string, string> = { lm1: "LM1 (L1, N1): ", lm2: "LM2 (R5, L2): ", lm3: "LM3 (R1, L3, N2, N12, F2): ", lm4: "LM4 (R2, SC12): ", lm5: "LM5 (R3, L13): ", lm9: "LM9 (L6, F2): ", lm12: "LM12 (L9, ", lm20: "LM20 (R6, L10): " };
    for (const [id, prefix] of Object.entries(rows)) {
      expect(LOCAL_CHECKS[id]!.name.startsWith(prefix), id).toBe(true);
      expect(LOCAL_CHECKS[id]!.step, id).toBe(id === "lm20" ? "B" : "A");
    }
    expect(localChecksOf("B").at(-1)).toBe(LOCAL_CHECKS.lm20!.name);
  });

  it("runs step A's rows in native-check.mjs in the table's order, each through run() with its start limit and its time", () => {
    const nativeCheck = source("native-check.mjs");
    let at = nativeCheck.indexOf('else if (step === "A") {');
    expect(at).toBeGreaterThan(0);
    for (const name of ["lm0", "lm1", "lm2", "lm3", "lm4", "lm5", "lm6", "lm7", "lm8", "lm9", "lm10", "lm11", "lm12", "lm18", "lm19"]) {
      const wired = nativeCheck.indexOf(`await run("${name}", async () => decide(LOCAL_CHECKS.${name}.name, await ${name}(`, at);
      expect(wired, name).toBeGreaterThan(at);
      at = wired;
    }
    // The disk pass's first status check right after LM0, once LM0's last reset has ended the app.
    const diskOn = nativeCheck.indexOf("record(LOCAL_CHECKS.diskOn.name, ");
    expect(diskOn).toBeGreaterThan(nativeCheck.indexOf('await run("lm0", '));
    expect(diskOn).toBeLessThan(nativeCheck.indexOf('await run("lm1", '));
    // One start limit for both steps (13 of a step's 15 minutes), its step named, and each check's time said.
    expect(nativeCheck.match(/const STARTS_BY_S = 13 \* 60;/g)).toHaveLength(1);
    expect(nativeCheck).toContain("(desktop.yml's local-${step.toLowerCase()})");
    expect(nativeCheck).toContain("info(`${name} took ${Math.round(process.uptime() - at)} s`);");
    // LM3, LM4, LM5, LM9 and LM12 sign in through the form and follow the app as 8p's rows do: attached sessions (K8), Windows only.
    for (const name of ["lm3", "lm4", "lm5", "lm9", "lm12"]) expect(nativeCheck, name).toContain(`else skip(LOCAL_CHECKS.${name}.name, SIGN_IN_ATTACHED);`);
    expect(nativeCheck).toContain('for (const key of ["lm3", "lm4", "lm5", "lm9", "lm12"]) members[key] = await createSyntheticMember(local.sql, { kind: "normal" });');
  });

  it("reads, in native-check.mjs's harness, the page's places and the app's files for the token, the attempt asked again, the rows, the picture and the deactivation by SQL", () => {
    const nativeCheck = source("native-check.mjs");
    const harness = nativeCheck.slice(nativeCheck.indexOf("const signInContext = {"), nativeCheck.indexOf("/** A local check's outcome, as record and skip take it. */"));
    expect(harness).toContain("inPage(PAGE_TOKENS)");
    expect(harness).toContain("scanForTokens(everywhere(), { caseless: windows, deadline: Date.now() + TOKEN_SCAN_WITHIN })");
    expect(harness).toContain("tokenFormsInText(local.output())");
    expect(harness).toContain('[{ attempt, username: "", password: "" }]');
    expect(harness).toContain("UPDATE users SET is_active = false WHERE id = ${members[key].id} RETURNING id");
    expect(harness).toContain("FROM ended_desktop_sessions WHERE user_id = ${members[key].id}");
    expect(harness).toContain("user_agent LIKE 'UNIIVERSE-Desktop/%'");
    expect(harness).toContain("inPage(PICTURE_DRAW, [members[key].id, ");
    expect(harness).toContain("copyOnDiskFor(read.value, members[key].id)");
    // The form's attempt id, set in the form's document before its submit (K11), as stub mode's N2 sets it.
    const changes = nativeCheck.slice(nativeCheck.indexOf("const changes = {"), nativeCheck.indexOf("let makeMember = null;"));
    expect(changes).toContain('inPage("const id = arguments[0]; crypto.randomUUID = () => id; return crypto.randomUUID() === id;", [attempt])');
    // The reset's keep option, passed through (LM20).
    expect(nativeCheck).toContain("resetMachine(ops, { ci: inCi, first: !firstResetPassed, keepAuthFailures })");
  });

  it("expects the server's own sentences, the throttle's numbers, the installation's name and the form's own parts, as their sources give them", () => {
    expect(GENERIC_REFUSAL).toBe(explainLoginFailure("member-0a1b2c3d4e5f"));
    for (const seconds of [1, 59, 60, 61, 119, 840, 899, 900]) {
      expect(tooManyAttempts(seconds), String(seconds)).toMatch(THROTTLE_MESSAGE);
      expect(throttleMinutes(tooManyAttempts(seconds)), String(seconds)).toBe(Math.ceil(seconds / 60));
    }
    expect(throttleMinutes(GENERIC_REFUSAL)).toBeNull();
    expect(throttleMinutes(null)).toBeNull();
    const throttle = source("../../../src/server/auth/throttle.ts");
    expect(throttle).toContain(`const MAX_FAILURES = ${THROTTLE_AFTER};`);
    expect(throttle).toContain(`const WINDOW_MS = ${THROTTLE_WINDOW_MINUTES} * 60 * 1000;`);
    expect(INSTALLATION_NAME).toBe(parseBranding({ productName: DEFAULT_INSTALLATION_NAME, teamName: DEFAULT_INSTALLATION_NAME, shortName: DEFAULT_INSTALLATION_NAME }).shortName);
    expect(BRAND_NAME).toBe('[data-testid="brand-wordmark-text"]');
    expect(source("../../../src/components/auth/brand-frame-view.tsx")).toMatch(/data-testid="brand-wordmark-text">\s*\{b\.shortName\}/);
    const form = source("../../../src/app/login/login-form.tsx");
    expect(LOGIN_ALERT).toBe('[data-testid="login-error"]');
    expect(form).toContain('data-testid="login-error"');
    expect(LOGIN_SUBMIT).toBe('[data-testid="login-form"] button[type="submit"]');
    expect(form).toContain('data-testid="login-form"');
    expect(form).toContain(`{pending ? "Signing in…" : "${SUBMIT_IDLE}"}`);
    expect(END_CHECK_WITHIN).toBeGreaterThan(END_CHECK_SETTLE);
    expect(TOKEN_SCAN_WITHIN).toBeLessThanOrEqual(3 * 60_000);
  });

  it("names an alert by what it is, never by its text", () => {
    expect(describeAlert(null)).toBe("nothing");
    expect(describeAlert(GENERIC_REFUSAL)).toMatch(/server's sentence/);
    expect(describeAlert(tooManyAttempts(840))).toMatch(/throttle's sentence, 14 minutes/);
    expect(describeAlert(tooManyAttempts(30))).toMatch(/throttle's sentence, 1 minute\b/);
    expect(describeAlert(CONNECTION_MESSAGE)).toMatch(/connection message/);
    expect(describeAlert("member-0a1b2c3d4e5f was not recognised")).toBe("another text");
  });

  it("counts a start at the sign-in only at /login with its own heading, nothing of a member and no screen; a page opened only off the sign-in and the password step, with no screen", () => {
    expect(atSignIn(signInPage())).toBe(true);
    for (const outcome of [null, signInPage({ path: "/public" }), signInPage({ heading: "Welcome" }), signInPage({ named: true }), signInPage({ screen: "connectionNeeded" }), signInPage({ stop: "unsupported" }), signInPage({ failed: true })]) expect(atSignIn(outcome), JSON.stringify(outcome)).toBe(false);
    expect(pageOpened(appPage())).toBe(true);
    for (const seen of [null, { path: null, screen: null }, appPage("/login"), appPage("/welcome"), { path: "/", screen: NOTICE_SCREEN }, { path: "/", screen: "accountEnded" }]) expect(pageOpened(seen), JSON.stringify(seen)).toBe(false);
    expect(describePage(appPage())).toBe("opened at /overview");
    expect(describePage({ path: "/", screen: NOTICE_SCREEN })).toBe(`at the ${NOTICE_SCREEN} screen`);
    expect(describePage(null)).toBe("with no page");
  });

  it("reads the page's places for a token's shape in the window's own document, in each encoding: each place said, the token never", async () => {
    type Page = { local?: Record<string, string>; session?: Record<string, string>; databases?: string[]; cookie?: string; href?: string; html?: string };
    const storage = (values: Record<string, string> = {}) => ({ length: Object.keys(values).length, key: (index: number) => Object.keys(values)[index] ?? null, getItem: (key: string) => values[key] ?? null });
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => (...values: unknown[]) => Promise<Array<{ place: string; forms: string[] }>>;
    const read = (page: Page) =>
      new AsyncFunction("localStorage", "sessionStorage", "indexedDB", "document", "location", PAGE_TOKENS)(
        storage(page.local),
        storage(page.session),
        { databases: async () => (page.databases ?? []).map((name) => ({ name, version: 1 })) },
        { cookie: page.cookie ?? "", documentElement: { outerHTML: page.html ?? "<html><body><h1>Settings</h1></body></html>" } },
        { href: page.href ?? "http://tauri.localhost/settings" },
      );
    const clean = await read({ local: { "uniiverse:theme": "dark" }, databases: ["uniiverse-copy"] });
    expect(clean.map((place) => place.place)).toEqual([...PAGE_PLACES]);
    expect(clean.every((place) => place.forms.length === 0)).toBe(true);
    const seen = await read({
      local: { "uniiverse:x": TOKEN_SHAPE },
      session: { carried: Buffer.from(JSON.stringify({ token: TOKEN_SHAPE })).toString("base64url") },
      databases: [`copy-${TOKEN_SHAPE}`],
      cookie: `t=${TOKEN_SHAPE.replace(".", "%2E")}`,
      href: `http://tauri.localhost/settings?t=${TOKEN_SHAPE}`,
      html: `<html><body><p>${TOKEN_SHAPE}</p></body></html>`,
    });
    expect(Object.fromEntries(seen.map((place) => [place.place, place.forms]))).toEqual({
      "local storage": ["utf8"],
      "session storage": ["base64url"],
      "IndexedDB's databases": ["utf8"],
      cookies: ["percent"],
      "the address": ["utf8"],
      "the document": ["utf8"],
    });
    // Self-contained: the window runs the scan's own source, and the source holds no token's shape itself.
    expect(PAGE_TOKENS).toContain(String(tokenFormsInText));
    expect(tokenFormsInText(PAGE_TOKENS)).toEqual([]);
  });

  it("LM1's verdict: the start and \"/\" at the sign-in, the installation's name, nothing stored, and no copy in a Disk start", () => {
    const good = (): Lm1Seen => ({ landed: signInPage(), opened: signInPage(), name: INSTALLATION_NAME, state: "none", copy: "disk", onDisk: copyOf(null), credentials: 0, inDiskPass: true });
    expect(lm1Verdict(good())).toMatchObject({ status: "pass" });
    const broken: Array<[string, Partial<Lm1Seen>]> = [
      ["the start lands on the team page", { landed: signInPage({ path: "/public", heading: "The team" }) }],
      ["nothing read at the start", { landed: null }],
      ['"/" opens a member\'s page', { opened: signInPage({ path: "/overview", heading: "Overview", named: true }) }],
      ["the website's neutral name", { name: "TEAM HUB" }],
      ["no name", { name: null }],
      ["a session", { state: "live" }],
      ["a credential", { credentials: 1 }],
      ["a copy on disk", { onDisk: copyOf(COPY_ONE, false) }],
      ["a directory left", { onDisk: { directory: true, sealed: false, member: false, copyId: null } }],
      ["the copy unread in a Disk start", { onDisk: null }],
      ["a Memory start in the disk pass", { copy: "memory", onDisk: null }],
    ];
    for (const [label, change] of broken) expect(lm1Verdict({ ...good(), ...change }).status, label).toBe("fail");
    const memory = lm1Verdict({ ...good(), copy: "memory", onDisk: null, inDiskPass: false });
    expect(memory.status).toBe("pass");
    expect(memory.detail).toMatch(/Disk start's/);
    expect(lm1Verdict({ ...good(), name: "member-5e1f0a2b3c4d" }).detail).not.toContain("member-5e1f0a2b3c4d");
  });

  it("LM2's verdict: one sign-in as the desktop's, answered 401, the server's sentence, and nothing stored", () => {
    const good = (): Lm2Seen => ({ form: signInPage(), attempt: { request: signInRequest(401), alert: GENERIC_REFUSAL }, sent: 1, before: machineState(0), after: machineState(0), state: "none" });
    expect(lm2Verdict(good())).toMatchObject({ status: "pass" });
    const broken: Array<[string, Partial<Lm2Seen>]> = [
      ["no form", { form: null, attempt: null, sent: 0 }],
      ["no request recorded", { attempt: { request: null, alert: null }, sent: 0 }],
      ["answered 200", { attempt: { request: signInRequest(200), alert: null } }],
      ["with Authorization", { attempt: { request: signInRequest(401, { requestHeaders: ["user-agent", "authorization"] }), alert: GENERIC_REFUSAL } }],
      ["with Cookie", { attempt: { request: signInRequest(401, { requestHeaders: ["user-agent", "cookie"] }), alert: GENERIC_REFUSAL } }],
      ["another agent", { attempt: { request: signInRequest(401, { desktopAgent: false }), alert: GENERIC_REFUSAL } }],
      ["no agent", { attempt: { request: signInRequest(401, { requestHeaders: ["host"], desktopAgent: false }), alert: GENERIC_REFUSAL } }],
      ["another text", { attempt: { request: signInRequest(401), alert: "Something went wrong." } }],
      ["no text", { attempt: { request: signInRequest(401), alert: null } }],
      ["sent twice", { sent: 2 }],
      ["a credential stored", { after: machineState(1) }],
      ["a session", { state: "live" }],
    ];
    for (const [label, change] of broken) expect(lm2Verdict({ ...good(), ...change }).status, label).toBe("fail");
  });

  it("LM20's verdict: 8 refusals with the server's sentence, then 429 with Retry-After and the throttle's wait, nothing stored, the throttle's rows kept by a reset inside LM20", () => {
    const refusals = (count: number) => Array.from({ length: count }, () => ({ request: signInRequest(401), alert: GENERIC_REFUSAL }));
    const throttled = (overrides: Partial<RecordedRequest> = {}, alert: string | null = tooManyAttempts(14 * 60)) => ({ request: signInRequest(429, overrides), alert });
    const kept = (): ResetResult => ({ ...resetDone(), authFailures: null });
    const good = (): Lm20Seen => ({ form: signInPage(), attempts: [...refusals(THROTTLE_AFTER), throttled()], sent: THROTTLE_AFTER + 1, before: machineState(0, 0), after: machineState(0, 2 * THROTTLE_AFTER), state: "none", kept: kept(), left: 2 * THROTTLE_AFTER });
    expect(lm20Verdict(good())).toMatchObject({ status: "pass" });
    const broken: Array<[string, Partial<Lm20Seen>]> = [
      ["throttled after 7", { attempts: [...refusals(THROTTLE_AFTER - 1), throttled(), throttled()] }],
      ["never throttled", { attempts: refusals(THROTTLE_AFTER + 1) }],
      ["stopped early", { attempts: [...refusals(THROTTLE_AFTER - 2), { request: null, alert: null }], sent: THROTTLE_AFTER - 2 }],
      ["no Retry-After", { attempts: [...refusals(THROTTLE_AFTER), throttled({ responseHeaders: ["content-type"] })] }],
      ["the generic sentence at the 9th", { attempts: [...refusals(THROTTLE_AFTER), throttled({}, GENERIC_REFUSAL)] }],
      ["no wait", { attempts: [...refusals(THROTTLE_AFTER), throttled({}, "Too many failed attempts. Try again in 0 minutes.")] }],
      ["a wait past the window", { attempts: [...refusals(THROTTLE_AFTER), throttled({}, "Too many failed attempts. Try again in 16 minutes.")] }],
      ["the 9th with Authorization", { attempts: [...refusals(THROTTLE_AFTER), throttled({ requestHeaders: ["user-agent", "authorization"] })] }],
      ["a 401 with Cookie", { attempts: [{ request: signInRequest(401, { requestHeaders: ["user-agent", "cookie"] }), alert: GENERIC_REFUSAL }, ...refusals(THROTTLE_AFTER - 1), throttled()] }],
      ["a tenth sent", { sent: THROTTLE_AFTER + 2 }],
      ["a credential stored", { after: machineState(1, 2 * THROTTLE_AFTER) }],
      ["a session", { state: "live" }],
      ["rows before the first attempt", { before: machineState(0, 3) }],
      ["no rows after", { after: machineState(0, 0), left: 0 }],
      ["the reset cleared them", { kept: { ...resetDone(), authFailures: { cleared: 16, left: 0 } }, left: 0 }],
      ["the reset not ok", { kept: { ...kept(), ok: false } }],
      ["no reset", { kept: null, left: null }],
    ];
    for (const [label, change] of broken) expect(lm20Verdict({ ...good(), ...change }).status, label).toBe("fail");
  });

  it("LM3's verdict: one sign-in as the desktop's, the page's 200 with no token, the notice before any copy, the session live in its folder claimed in place, one desktop row with the desktop's agent", () => {
    const good = (): Lm3Seen => ({
      who: "lm3",
      tag: "tag-lm3",
      inDiskPass: true,
      mode: "disk",
      before: claimedBy(null),
      answer: { status: 200, kind: null, restarting: false },
      signIns: [signInRequest(200)],
      replay: { status: 200, restarting: false, tokens: [], sent: 0 },
      shown: { path: "/", screen: NOTICE_SCREEN },
      opened: appPage(),
      atNotice: copyOf(null),
      made: copyOf(COPY_ONE),
      status: { state: "live", member: "lm3" },
      snapshot: true,
      statusTokens: [],
      after: claimedBy("tag-lm3"),
      rows: { rows: 1, desktop: 1, agent: 1 },
    });
    expect(lm3Verdict(good())).toMatchObject({ status: "pass" });
    const broken: Array<[string, Partial<Lm3Seen>]> = [
      ["refused", { answer: { status: null, kind: "alert", restarting: false } }],
      ["a restart", { answer: { status: 200, kind: null, restarting: true } }],
      ["two sign-ins", { signIns: [signInRequest(200), signInRequest(200)] }],
      ["none recorded", { signIns: [] }],
      ["with Authorization", { signIns: [signInRequest(200, { requestHeaders: ["user-agent", "authorization"] })] }],
      ["with Cookie", { signIns: [signInRequest(200, { requestHeaders: ["user-agent", "cookie"] })] }],
      ["another agent", { signIns: [signInRequest(200, { desktopAgent: false })] }],
      ["the page's reply holds the token", { replay: { status: 200, restarting: false, tokens: ["utf8"], sent: 0 } }],
      ["the attempt sent again", { replay: { status: 200, restarting: false, tokens: [], sent: 1 } }],
      ["the attempt not kept", { replay: { status: 400, restarting: false, tokens: [], sent: 1 } }],
      ["no replay", { replay: null }],
      ["the status holds the token", { statusTokens: ["base64url"] }],
      ["another member's snapshot", { snapshot: false }],
      ["no snapshot", { snapshot: null }],
      ["no notice in a Disk start", { shown: appPage() }],
      ["a copy before Continue", { atNotice: copyOf(COPY_ONE) }],
      ["the copy unread at the notice", { atNotice: null }],
      ["Continue does not open the app", { opened: { path: "/", screen: NOTICE_SCREEN } }],
      ["no copy made", { made: copyOf(null) }],
      ["a copy for another account", { made: copyOf(COPY_ONE, false) }],
      ["the session ended", { status: { state: "ended", member: "lm3" } }],
      ["another member's session", { status: { state: "live", member: "normal" } }],
      ["the folder not claimed", { after: claimedBy(null) }],
      ["another member's folder", { after: claimedBy("tag-normal") }],
      ["a new folder", { after: claimedBy("tag-lm3", "f2") }],
      ["claimed before", { before: claimedBy("tag-normal") }],
      ["web-folder.json unread", { before: null }],
      ["two rows", { rows: { rows: 2, desktop: 2, agent: 2 } }],
      ["a website row", { rows: { rows: 1, desktop: 0, agent: 0 } }],
      ["another agent stored", { rows: { rows: 1, desktop: 1, agent: 0 } }],
      ["a Memory start in the disk pass", { mode: "memory" }],
    ];
    for (const [label, change] of broken) expect(lm3Verdict({ ...good(), ...change }).status, label).toBe("fail");
    const memory = (change: Partial<Lm3Seen> = {}) => lm3Verdict({ ...good(), mode: "memory", inDiskPass: false, shown: appPage(), opened: appPage(), atNotice: null, made: null, ...change });
    expect(memory().status).toBe("pass");
    expect(memory().detail).toMatch(/Disk start's/);
    expect(memory({ shown: { path: "/", screen: NOTICE_SCREEN } }).status).toBe("fail");
  });

  it("LM4's verdict: no token's shape in the page's places, the app's files or the server's output; a file it could not read is said, not failed", () => {
    const scan = (change: Partial<TokenScan> = {}): TokenScan => ({ files: 120, older: 4, unreadable: 0, codes: {}, holding: 0, found: [], unfinished: false, ...change });
    const good = (): Lm4Seen => ({ page: PAGE_PLACES.map((place) => ({ place, forms: [] })), files: scan(), server: [] });
    expect(lm4Verdict(good())).toMatchObject({ status: "pass" });
    const locked = lm4Verdict({ ...good(), files: scan({ unreadable: 2, codes: { EBUSY: 2 } }) });
    expect(locked.status).toBe("pass");
    expect(locked.detail).toMatch(/2 could not be read \(EBUSY 2\)/);
    const broken: Array<[string, Partial<Lm4Seen>]> = [
      ["the page unread", { page: null }],
      ["a place unread", { page: PAGE_PLACES.slice(1).map((place) => ({ place, forms: [] })) }],
      ["in local storage", { page: PAGE_PLACES.map((place, index) => ({ place, forms: index === 0 ? ["utf8"] : [] })) }],
      ["in the address, percent-encoded", { page: PAGE_PLACES.map((place) => ({ place, forms: place === "the address" ? ["percent"] : [] })) }],
      ["in a file", { files: scan({ holding: 1, found: [{ encoding: "utf16le", place: "the app's folder", files: 1 }] }) }],
      ["the scan unfinished", { files: scan({ unfinished: true }) }],
      ["no file read", { files: scan({ files: 0 }) }],
      ["in the server's output", { server: ["base64url"] }],
    ];
    for (const [label, change] of broken) expect(lm4Verdict({ ...good(), ...change }).status, label).toBe("fail");
    expect(lm4Verdict({ ...good(), files: scan({ holding: 1, found: [{ encoding: "utf8", place: "%TEMP%", files: 1 }] }) }).detail).toMatch(/%TEMP% as utf8 1/);
  });

  it("LM5's verdict: the recording's headers, request by request, the picture's included", () => {
    const recorded = (method: string, path: string, headers: string[], change: Partial<RecordedRequest> = {}): RecordedRequest => ({ method, path, requestHeaders: headers, responseHeaders: ["content-type"], status: 200, desktopAgent: true, tokenInTarget: false, ...change });
    const PICTURE = "/api/desktop/images/avatars/00000000-0000-4000-8000-0000000000c3";
    const good = (): RecordedRequest[] => [
      recorded("POST", "/api/desktop/session", ["host", "content-type", "user-agent"]),
      recorded("GET", "/api/desktop/session", ["host", "authorization", "user-agent"]),
      recorded("GET", PICTURE, ["host", "authorization", "user-agent"]),
      recorded("POST", "/api/desktop/actions/run", ["host", "authorization", "content-type", "user-agent"]),
    ];
    expect(lm5Verdict(good())).toMatchObject({ status: "pass" });
    const broken: Array<[string, RecordedRequest[]]> = [
      ["nothing recorded", []],
      ["no sign-in", good().slice(1)],
      ["no picture", good().filter((request) => request.path !== PICTURE)],
      ["a sign-in with Authorization", [recorded("POST", "/api/desktop/session", ["authorization", "user-agent"]), ...good().slice(1)]],
      ["a sign-in with Cookie", [recorded("POST", "/api/desktop/session", ["cookie", "user-agent"]), ...good().slice(1)]],
      ["Authorization outside /api/desktop/", [...good(), recorded("GET", "/api/health", ["authorization", "user-agent"])]],
      ["the picture without its bearer", good().map((request) => (request.path === PICTURE ? { ...request, requestHeaders: ["host", "user-agent"] } : request))],
      ["the action call without its bearer", good().map((request) => (request.path === "/api/desktop/actions/run" ? { ...request, requestHeaders: ["host", "user-agent"] } : request))],
      ["a check without its bearer", [...good(), recorded("GET", "/api/desktop/session", ["user-agent"])]],
      ["an Origin", good().map((request, index) => (index === 3 ? { ...request, requestHeaders: [...request.requestHeaders, "origin"] } : request))],
      ["a Sec-Fetch-Site on the picture", good().map((request) => (request.path === PICTURE ? { ...request, requestHeaders: [...request.requestHeaders, "sec-fetch-site"] } : request))],
      ["a Cookie on the picture", good().map((request) => (request.path === PICTURE ? { ...request, requestHeaders: [...request.requestHeaders, "cookie"] } : request))],
      ["a token's shape in a target", good().map((request, index) => (index === 2 ? { ...request, tokenInTarget: true } : request))],
      ["a Set-Cookie", good().map((request, index) => (index === 0 ? { ...request, responseHeaders: ["content-type", "set-cookie"] } : request))],
      ["no User-Agent", good().map((request, index) => (index === 1 ? { ...request, requestHeaders: ["host", "authorization"], desktopAgent: false } : request))],
      ["another agent", good().map((request, index) => (index === 2 ? { ...request, desktopAgent: false } : request))],
    ];
    for (const [label, requests] of broken) expect(lm5Verdict(requests).status, label).toBe("fail");
  });

  it("LM9's verdict: the same folder and the same copy after a relaunch, and after a session that ended without a sign-out, with no notice again", () => {
    const live = { state: "live", member: "lm9" };
    const good = (): Lm9Seen => ({
      who: "lm9",
      tag: "tag-lm9",
      inDiskPass: true,
      mode: "disk",
      folder: "f1",
      first: { notice: true, page: appPage(), made: copyOf(COPY_ONE) },
      back: { page: appPage(), status: live, web: claimedBy("tag-lm9"), copy: copyOf(COPY_ONE) },
      ended: { deleted: 1, call: 401, ended: true },
      again: { answer: { status: 200, kind: null, restarting: false }, page: appPage(), status: live, web: claimedBy("tag-lm9"), copy: copyOf(COPY_ONE) },
    });
    expect(lm9Verdict(good())).toMatchObject({ status: "pass" });
    const again = (change: Partial<Lm9Seen["again"]>): Partial<Lm9Seen> => ({ again: { ...good().again, ...change } });
    const back = (change: Partial<Lm9Seen["back"]>): Partial<Lm9Seen> => ({ back: { ...good().back, ...change } });
    const broken: Array<[string, Partial<Lm9Seen>]> = [
      ["no notice in a Disk start", { first: { notice: false, page: appPage(), made: copyOf(COPY_ONE) } }],
      ["no copy made", { first: { notice: true, page: appPage(), made: copyOf(null) } }],
      ["the relaunch at the sign-in", back({ page: appPage("/login") })],
      ["the relaunch's session ended", back({ status: { state: "ended", member: "lm9" } })],
      ["the relaunch in another folder", back({ web: claimedBy("tag-lm9", "f2") })],
      ["the relaunch on another copy", back({ copy: copyOf(COPY_TWO) })],
      ["no row deleted", { ended: { deleted: 0, call: 200, ended: false } }],
      ["the next call answered", { ended: { deleted: 1, call: 200, ended: false } }],
      ["the session not ended", { ended: { deleted: 1, call: 401, ended: false } }],
      ["the sign-in refused", again({ answer: { status: null, kind: "alert", restarting: false } })],
      ["the sign-in restarts", again({ answer: { status: 200, kind: null, restarting: true } })],
      ["the notice again", again({ page: { path: "/", screen: NOTICE_SCREEN } })],
      ["not live", again({ status: { state: "ended", member: "lm9" } })],
      ["a new folder", again({ web: claimedBy("tag-lm9", "f2") })],
      ["the folder unclaimed", again({ web: claimedBy(null) })],
      ["another copyId", again({ copy: copyOf(COPY_TWO) })],
      ["the copy unread", again({ copy: null })],
      ["a Memory start in the disk pass", { mode: "memory" }],
    ];
    for (const [label, change] of broken) expect(lm9Verdict({ ...good(), ...change }).status, label).toBe("fail");
    const memory = lm9Verdict({ ...good(), mode: "memory", inDiskPass: false, first: { notice: false, page: appPage(), made: null }, back: { ...good().back, copy: null }, again: { ...good().again, copy: null } });
    expect(memory.status).toBe("pass");
    expect(memory.detail).toMatch(/Disk start's/);
  });

  it("LM12's verdict: both refusals with the server's sentence and nothing stored; the deactivation by SQL with no note; one end check after the refusal, and nothing deleted", () => {
    const refusal = (change: Partial<Refusal> = {}): Refusal => ({ alert: GENERIC_REFUSAL, statuses: [401], credentials: { before: 0, after: 0 }, state: "none", endChecks: null, ...change });
    const ended = (change: Partial<Refusal> = {}) => refusal({ credentials: { before: 1, after: 1 }, state: "ended", endChecks: [401], ...change });
    const good = (): Lm12Seen => ({
      who: "lm12",
      tag: "tag-lm12",
      inDiskPass: true,
      mode: "disk",
      inactive: refusal(),
      folder: "f1",
      opened: appPage(),
      made: copyOf(COPY_ONE),
      written: { written: 4, of: 4 },
      control: { found: 4, said: "4 of 4 found" },
      deactivated: { done: true, notes: 0 },
      ended: true,
      refresh: [401],
      hidden: copyOf(COPY_ONE),
      refused: ended(),
      after: { state: "ended", web: claimedBy("tag-lm12"), credential: true, copy: copyOf(COPY_ONE) },
      kept: { found: 4, said: "4 of 4 found" },
    });
    expect(lm12Verdict(good())).toMatchObject({ status: "pass" });
    const after = (change: Partial<Lm12Seen["after"]>): Partial<Lm12Seen> => ({ after: { ...good().after, ...change } });
    const broken: Array<[string, Partial<Lm12Seen>]> = [
      ["the inactive member's other text", { inactive: refusal({ alert: "Something went wrong." }) }],
      ["the inactive member signed in", { inactive: refusal({ alert: null, statuses: [200], state: "live" }) }],
      ["the inactive member's credential", { inactive: refusal({ credentials: { before: 0, after: 1 } }) }],
      ["the app not opened", { opened: appPage("/login") }],
      ["no copy made", { made: copyOf(null) }],
      ["a marker not written", { written: { written: 3, of: 4 } }],
      ["the control finds none", { control: { found: 0, said: "none found" } }],
      ["not deactivated", { deactivated: { done: false, notes: 0 } }],
      ["a note written", { deactivated: { done: true, notes: 1 } }],
      ["the session not ended", { ended: false }],
      ["no 401 at the relaunch", { refresh: [200] }],
      ["the copy replaced at the end", { hidden: copyOf(COPY_TWO) }],
      ["the copy gone at the end", { hidden: copyOf(null) }],
      ["no text at the refusal", { refused: ended({ alert: null }) }],
      ["two sign-ins", { refused: ended({ statuses: [401, 401] }) }],
      ["the credential deleted", { refused: ended({ credentials: { before: 1, after: 0 } }) }],
      ["the session state changed", { refused: ended({ state: "none" }) }],
      ["no end check", { refused: ended({ endChecks: [] }) }],
      ["two end checks", { refused: ended({ endChecks: [401, 401] }) }],
      ["an unanswered end check", { refused: ended({ endChecks: [null] }) }],
      ["an end check answered 200", { refused: ended({ endChecks: [200] }) }],
      ["signed out after", after({ state: "none" })],
      ["a new folder", after({ web: claimedBy(null, "f2") })],
      ["the owner gone", after({ web: claimedBy(null) })],
      ["the credential gone", after({ credential: false })],
      ["the copy gone", after({ copy: copyOf(null) })],
      ["the markers gone", { kept: { found: 0, said: "none found" } }],
      ["a Memory start in the disk pass", { mode: "memory" }],
    ];
    for (const [label, change] of broken) expect(lm12Verdict({ ...good(), ...change }).status, label).toBe("fail");
    const memory = lm12Verdict({ ...good(), mode: "memory", inDiskPass: false, made: null, hidden: null, written: { written: 0, of: 0 }, control: { found: 0, said: "not read" }, after: { ...good().after, copy: null }, kept: { found: 0, said: "not read" } });
    expect(memory.status).toBe("pass");
    expect(memory.detail).toMatch(/Disk start's/);
  });

  it("LM1, LM2 and LM20 pass against a signed-out app that does what 8s, 8t and the throttle build, and say nothing of the member", async () => {
    for (const check of [lm1, lm2, lm20]) {
      const { context } = signedOutWorld();
      const verdict = await check(context);
      expect(verdict, check.name).toMatchObject({ status: "pass" });
      saysNothingOfTheMember(verdict.detail);
    }
    // LM20: 8 wrong sign-ins of one member, then the 9th; the reset inside LM20 keeps the throttle's rows.
    const { context, w } = signedOutWorld();
    expect((await lm20(context)).status).toBe("pass");
    expect(w.recorded.filter((request) => request.status === 401)).toHaveLength(THROTTLE_AFTER);
    expect(w.recorded.filter((request) => request.status === 429)).toHaveLength(1);
    expect(w.resets).toEqual([false, true]);
    expect(w.rows).toBe(2 * THROTTLE_AFTER);
  });

  it("LM1, LM2 and LM20 fail when the signed-out app or its server breaks their rule", async () => {
    const fails = async (check: (context: SessionContext) => Promise<{ status: string; detail: string }>, faults: SignedOutFaults) => {
      const verdict = await check(signedOutWorld(faults).context);
      expect(verdict.status, `${check.name} ${JSON.stringify(faults)}`).toBe("fail");
      saysNothingOfTheMember(verdict.detail);
    };
    await fails(lm1, { landAt: "/public" });
    await fails(lm1, { name: "TEAM HUB" });
    await fails(lm1, { copy: true });
    await fails(lm1, { mode: "memory", diskPass: true });
    await fails(lm2, { otherText: true });
    await fails(lm2, { stores: true });
    await fails(lm2, { cookie: true });
    await fails(lm20, { noThrottle: true });
    await fails(lm20, { noRetryAfter: true });
    await fails(lm20, { stores: true });
    await fails(lm20, { clearsAlways: true });
    // A reset that refuses fails each before it starts anything.
    for (const check of [lm1, lm2, lm20]) {
      const { context, w } = signedOutWorld({ reset: { ...resetDone(), ok: false, refused: "the app's data folder was there before the run" } });
      expect((await check(context)).detail, check.name).toMatch(/^the reset refused: /);
      expect(w.started, check.name).toBe(false);
    }
  });

  it("LM3, LM4, LM5, LM9 and LM12 pass against 8p's model of the shell with what 8t, 8o and 8k build", async () => {
    for (const check of [lm3, lm4, lm5, lm9, lm12]) {
      const { context } = signInWorld();
      const verdict = await check(context);
      expect(verdict, check.name).toMatchObject({ status: "pass" });
      saysNothingOfTheMember(verdict.detail);
    }
    // LM12: one end check after the refusal, answered 401 (signed-out), and nothing deleted.
    const { context, w } = signInWorld();
    expect((await lm12(context)).status).toBe("pass");
    const refused = w.requests.map((request, index) => ({ request, index })).filter(({ request }) => request.method === "POST" && request.path === "/api/desktop/session" && request.status === 401).at(-1)!.index;
    expect(w.requests.slice(refused + 1).filter((request) => request.method === "GET" && request.requestHeaders.includes("authorization")).map((request) => request.status)).toEqual([401]);
    // A Memory start, outside the disk pass, passes on the rest of each row.
    for (const check of [lm3, lm4, lm5, lm9, lm12]) expect((await check(signInWorld({ mode: "memory" }).context)).status, `${check.name} in a Memory start`).toBe("pass");
  });

  it("LM3, LM4, LM5, LM9 and LM12 fail when the shell, the page or the server breaks their rule", async () => {
    const fails = async (check: (context: SignInContext) => Promise<{ status: string; detail: string }>, faults: SignInFaults) => {
      const verdict = await check(signInWorld(faults).context);
      expect(verdict.status, `${check.name} ${JSON.stringify(faults)}`).toBe("fail");
      saysNothingOfTheMember(verdict.detail);
    };
    await fails(lm3, { tokenToPage: true });
    await fails(lm3, { copyBeforeNotice: true });
    await fails(lm3, { noNotice: true });
    await fails(lm3, { mode: "memory", diskPass: true });
    await fails(lm4, { pageToken: true });
    await fails(lm4, { fileToken: true });
    await fails(lm4, { serverToken: true });
    await fails(lm5, { extraHeader: "origin" });
    await fails(lm5, { extraHeader: "sec-fetch-site" });
    await fails(lm5, { extraHeader: "cookie" });
    await fails(lm5, { pictureWithoutBearer: true });
    await fails(lm9, { newCopy: true });
    await fails(lm9, { noNotice: true });
    await fails(lm12, { note: true });
    await fails(lm12, { endDeletes: true });
    await fails(lm12, { noEndCheck: true });
    // A reset that refuses fails each before it launches anything.
    for (const check of [lm3, lm4, lm5, lm9, lm12]) {
      const { context, w } = signInWorld();
      const refusing: SignInContext = { ...context, reset: async () => ({ ...resetDone(), ok: false, refused: "the app's data folder was there before the run" }) };
      expect((await check(refusing)).detail, check.name).toMatch(/^the reset refused: /);
      expect(w.running, check.name).toBe(false);
    }
  });
});
