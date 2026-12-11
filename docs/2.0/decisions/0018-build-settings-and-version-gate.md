# ADR 0018: build-time settings and the desktop's version gate

- **Status:** Accepted, 11 Dec 2026 (phase 7). It amends [ADR 0002](0002-desktop-shell.md), [ADR 0008](0008-updates-and-signing.md), [ADR 0012](0012-desktop-action-call.md) and [ADR 0013](0013-platform-differences.md), which say so at the top.
- **Corrected by [ADR 0025](0025-desktop-endpoint-failures-and-the-minimum-version.md)**, 11 Dec 2026, after phase 7's exit review (M1-SRV-2): `MIN_DESKTOP_VERSION` is a reviewed constant in `src/server/desktop/client-version.ts`, beside the rule for changing it, not in `src/proxy.ts`. The proxy asks that module's `desktopVersionRefused` about each request. Its first bullet under "The minimum version" is read with that.
- **Risk:** medium under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md): the gate is a server change in front of every desktop endpoint, and the facts are a permanent contract with installed desktops. One independent review (R3), with fix rounds.
- **Needs the owner:** nothing now. Each raise of the minimum version will (AW3), and the gate reaches production only with D8.

## Context

The web reads some of its settings from the server's environment at build or run time: the time zone every date is written in (`NEXT_PUBLIC_UNIIVERSE_TIME_ZONE`), the server the sign-up's region selector starts on (`RIOT_DEFAULT_PLATFORM`), whether Riot is set up. The desktop is built once and installed on members' PCs, and its build holds no server value ([ADR 0015](0015-release-build.md)), so it wrote every date in the default zone, whatever the deployment's.

Installed desktops and the server also update separately. ADR 0012 named "the update check's minimum version" as the lever for retiring an action's old shape, but nothing enforced one. Since ADR 0021 the desktop is updated through the Microsoft Store, and the app's own updater is off in Store builds, so the server must be able to tell an outdated desktop so itself.

## Decision

**Settings come from the server's word, not the build.**
- The desktop build holds no server value. Its inputs are the fixed desktop values of ADR 0015 and the website's public origin, `UNIIVERSE_SERVER_ORIGIN`, which the shell already compiles in. The page build reads the same variable (`build/server-origin.ts`, the define `__UNIIVERSE_SERVER_ORIGIN__`): a value the shell's own rule refuses, or one with a `?` or `#`, stops the build; unset, both use `http://127.0.0.1:3000`. Where a page names the website for people to open (the account details an administrator copies for a new member), the desktop names this origin, and the website its own (`src/lib/website-address.ts`).
- Whatever the server's environment decides reaches the device as the server's facts (`src/server/desktop/server-facts.ts`). They gain two optional fields: `timeZone`, the zone the server's pages write dates in (an IANA name, or a UTC offset whose sign is `+`, `-` or U+2212, at most 64 characters), and `defaultRiotPlatform`.
- The facts are a contract with installed desktops: a field is never renamed or given another meaning, a new field is optional, an unknown field is ignored, and a missing fact reads as the web's default (Sydney; `oc1`). Phase 8 restores the facts before the first render; sign-out clears them.
- Two seams, each the one read of its setting: `src/lib/time-zone-setting.ts` (held to that by `src/server/riot/configured.test.ts`) and `src/lib/website-address.ts`. `defaultPlatform` moves into `src/server/riot/configured.ts` and joins its swap. `src/lib/format.ts` asks for the zone each time it writes a date, so a zone that arrives later applies from the next date, with no reload.

**The minimum version.**
- `MIN_DESKTOP_VERSION`, a reviewed constant in `src/proxy.ts` (2.0.0-alpha.0), gates every `/api/desktop` path except sign-in, sign-out and the update check, the image routes included. It runs before the accounts check.
- It reads the version from the shell's User-Agent, `UNIIVERSE-Desktop/<version>` ([ADR 0015](0015-release-build.md)), and lets an unreadable one through: it is about compatibility, never authorization, and every endpoint still checks the session.
- Below the minimum the answer is 426 with `{"ok":false,"error":"outdated"}` and no-store: a permanent contract. The shell hands it on unchanged and keeps the session; it forgets a token only on a 401. The action call shows ADR 0012's "outdated" message; the image scheme answers 502 ([ADR 0014](0014-desktop-images.md)); at phase 8's start and at phase 9's pulls it leads to the update screen ([ADR 0022](0022-connectivity-required.md)), and the sync pauses until the app restarts.
- **The rule for raising it**, which `RELEASING.md` carries from phase 16 (AW3): raise the minimum only after a release at or above it is published and offered to members, and in the same reviewed change that retires an old action shape or sync protocol. Each raise is a production deployment that needs the owner's approval; the first minimum is approved with D8. A raise is undone by lowering the constant and deploying again.

**Downloads and the clipboard.** No native power is added. wry accepts every download and hides WebView2's download panel, as read from its source (`wry-0.58.2/src/webview2/mod.rs`), so the erasure records' export saves to Downloads (AW4). ADR 0016's navigation rule admits `blob:` addresses of the app's own origin, which the export creates. The clipboard is the web's own API. A later permission handler, if one is added, keeps clipboard reading denied and decides automatic downloads explicitly.

## What it amends

- **ADR 0002.** The server address fixed at build time also reaches the page build, under one rule for both. Saving an export needs no named command: WebView2's own download, as wry configures it.
- **ADR 0008.** The minimum version is enforced by the server on every desktop endpoint, not offered through the update answer. While Store builds keep the updater off (ADR 0021), the 426 is how an outdated desktop learns it must update; an update answer's `required` field matters only if the signed-installer route returns.
- **ADR 0012.** "The update check's minimum version" is this gate, and a 426 from it reads as `outdated`, as an unknown action does.
- **ADR 0013.** Two more seams swapped by file (the time zone setting and the website's address), and two more facts, under the same contract.

## Alternatives considered

| Alternative | Why not |
|---|---|
| The time zone written into the desktop's build | A deployment's change would need a new desktop release, and a build made for one server would show another's times |
| The minimum version in the update answer only | Store builds have no updater; and a desktop that never asks would never learn it is outdated |
| Refusing an unreadable User-Agent | The gate would become an authorization check that a header decides; every endpoint already checks the session |
| A gate on sign-in, sign-out and the update check too | An outdated desktop could not sign out, nor learn of the update |
| A named command to save exports, or a "show in folder" button | A new native power for what WebView2 already does; AW4 adds one only if acceptance shows a need |

## Consequences

- Until phase 8 carries the facts, the desktop writes dates in Sydney's zone and offers `oc1` first, whatever the server's settings. Whether production sets either variable is the owner's information question; the design gives the same result either way.
- Raising the minimum pauses every older desktop until it updates. Sign-in, sign-out and the update check keep working.
- The gate is a server addition: it reaches production with the other 2.0 server changes, under D8 (phase 18).
- Tracked (`PLAN.md` §8): on Windows an export is saved silently, which is for the owner's acceptance (phase 19); the download's notice shows before the save finishes, and a failed save still reads as success, and the export's own page has not run in WebView2 (phase 10). The page's download and the clipboard themselves have passed in WebView2 (Evidence, below).

## Evidence

In `docs/2.0/PLAN.md` §1's levels.

- **Tested locally (Linux).** The gate in `src/proxy.test.ts` and `src/server/desktop/client-version.test.ts`, which also holds `Cargo.toml`'s version equal to `apps/desktop/package.json`'s, so the web's own tests check the version the User-Agent carries; the facts' reading and its producer's round trip (`server-facts.test.ts`, offsets with U+2212 included); the time zone's one read; the desktop's settings seams in its unit tests and `time-zone.spec.ts`; the copied account details, which name the website, and the erasure records' export, saved under the export's date with the server's answer (E4a), in Chromium (`files-and-clipboard.spec.ts`); the shell's handling of the 426 (`tests/server_client.rs`); the build's origin rule (`build/server-origin.test.ts`). In the release shell on WebKitGTK, the native check's additions of step 7s (at `36d7eee`, and again at `eb0693c` in phase 7's exit check): `outdated`, where a 426 reaches the page with its status and body, sent with the bearer, and the session stays signed in; `userAgent`, which now counts the pictures among the requests that carry it; `download`, where the page's own download saves the same bytes in the download folder and the page stays; and `clipboard`, where text the page writes is pasted back and read from outside.
- **Tested on Windows**, on GitHub's windows-2025 runner, in Desktop runs started by hand:
  - in WebView2, every request the server received, from both shells, carried `UNIIVERSE-Desktop/2.0.0-alpha.0`: three sign-ins, four server calls and a sign-out (run 48732944342);
  - under `cargo test` with MSVC, the shell handed the minimum version's 426 on unchanged and kept the session (runs 48730525376, 48732944342 and 48780772937);
  - the desktop's `time-zone.spec.ts` and `files-and-clipboard.spec.ts` passed in Playwright's Chromium on the runner, not in WebView2: in run 48730525376 (at `eaa5809`) the latter held only the copied account details, before E4a's test; in run 48780772937 (at `eb0693c`) E4a passed too (`files-and-clipboard.spec.ts:86`);
  - in WebView2, in phase 7's exit check (run 48780772937, at `eb0693c`): in both shells a 426 reached the page with its status and body, sent with the bearer, and the session stayed signed in (`outdated`); every request the server received carried the User-Agent, 15 from the release shell with 3 pictures among them, and 10 from the test shell; the page's own download saved the same 82 bytes in `%USERPROFILE%\Downloads` and the page stayed (`download`); and text the page wrote on a click was pasted back and read by `Get-Clipboard` (`clipboard`).
- **Not yet:** the erasure records' export from its own page in WebView2 (phase 10); the gate on a deployed server (D8).

## Review

One independent review (R3) of the settings and the gate. Its finding that a test's comment claimed one version source before the branch had one was fixed with a test that holds `Cargo.toml` to `package.json` (`1131541`). A later round fixed the facts dropping a UTC offset written with U+2212, which made the device write dates in Sydney's zone (`0ba162f`, with tests that failed first), and corrected three comments.
