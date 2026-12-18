# iOS Simulator checks (the installed app on real iOS WebKit)

The browser tests run Chromium and Playwright's WebKit on Linux. Neither is iOS: neither has a Home
Screen app, the status bar, iOS's safe areas, or the way iOS sizes an installed app's viewport on a
cold launch. The **iOS Simulator** workflow runs the real thing on GitHub's macOS runners: Apple's
iOS runtimes, Mobile Safari, and the app added to the Home Screen and opened from its icon.

It was built for the installed app's cold launch (docs/MOBILE.md, "The installed app's cold
launch"), and it is the check to run before releasing anything that touches the shell, the safe
areas, viewport units or fixed and sticky positioning.

## Cost and when it runs

- **On demand only**: Actions → iOS Simulator → Run workflow, on `main` or any branch. Or push a
  throw-away branch named `ios-sim/<anything>`, which runs it on that branch without a pull request.
  It never runs on pull requests, on `main` or on a schedule (CLAUDE.md §6; the owner approved this
  workflow on 11 Dec 2026).
- **Free**: GitHub's standard macOS runners cost nothing on a public repository. Nothing touches
  production, Vercel or Supabase: the app is built and started on the runner on the in-memory demo
  database, with no secrets. A free account runs at most 5 macOS jobs at once; more wait in a queue.
- **Time**: 40–70 minutes of runner time per device job (most of it booting simulators and the
  first page of a new web app, which a loaded runner can take a minute to draw).

## What a run does

For each device (`devices: core` = iPhone 16, 393 × 852 pt, on the newest and the oldest iOS 26
runtime; `all` adds the largest iPhone, an iPhone SE with a home button, and iOS 27):

1. A fresh simulator is created and booted; the status bar is fixed at 9:41 so screenshots compare.
2. **Safari's own tab**: Safari is ended and the Team page opened by its address, `SAFARI_LOADS`
   times (default 3): normal browsing, cold.
3. **Add to Home Screen**: Safari's Share menu is driven with AXe (taps on the simulator's screen,
   like a finger). Where the menu cannot be driven, a web clip is written into the simulator's data
   and SpringBoard restarted (the summary says "SEEDED BUNDLE"); its first launch can report
   `display-mode: browser`, or place the page *below* the status bar (top inset 0, the viewport
   short by the status bar), so that launch is not trusted, but every later launch from its icon is
   the installed app (`navigator.standalone` and `display-mode: standalone`). Before each cold
   relaunch the icon is found again by its label: the Home Screen can rearrange after the first
   launch, and a remembered point once opened the Watch app six times.
4. **Launches of the installed app** (`launches`, default `terminate*6,turn,sideways,warm`):
   - `terminate`: the web app's process ended (`simctl terminate`), its icon tapped: a **cold**
     launch, as after swiping it away in the app switcher.
   - `turn`: the running app turned sideways and back with Simulator.app's own shortcut (Xcode 26
     images; Xcode 27 has no Simulator.app there, so it is skipped and listed).
   - `sideways`: a cold launch with the phone held sideways.
   - `reboot`: the simulated phone restarted, then the icon tapped.
   - `warm`: Home, then the icon again (the page is resumed, not loaded).
5. Every launch is filmed (`simctl io recordVideo`) and screenshotted twice.

## How a launch is measured

A local proxy adds `.github/ios-simulator/agent.js` to every page of the demo build (never to the
app itself, never to production). It runs first in `<head>`, before the page's own scripts, and
records, on every animation frame for 6 seconds from the first:

- the viewport (`innerHeight`, the root's `clientHeight`, the visual viewport), `screen.height`;
- the tab bar's top, bottom and padding (over the home indicator); the top bar's bottom (under the
  status bar); the top of the page's frame; the height of `#content`;
- the launch correction's values (`--screen-h`, the top bar's resolved padding);
- every `resize` event.

Only numbers and test ids: no text, no names (CLAUDE.md: nothing personal in a job's output).

**The verdict** (`launchVerdict` in the driver): a launch is **RIGHT** when every frame that has
the shell has the settled layout, within 1 px: the tab bar's foot and its padding, the top bar's
foot and the page frame's top, compared with the last frame (6 s in), and the settled tab bar
stands on the screen's foot (or, in Safari's tab, the viewport's; a launch whose settled tab bar is
hidden, as sideways on some pages, skips that last check). Otherwise it is **MOVED**, with
what moved and from where to where (`tbBottom 793->852; tbPad 0px->34px; tpBottom 97->156` was the
bug). A change of `#content`'s height alone is listed separately as a content shift (a page's own
layout, not the shell). A launch the harness could not make (no page after the tap, a skipped kind)
has no verdict and is listed, never counted as passed.

**The video** is the cross-check that the frames are what was on the screen: `band` is the height
of the even-coloured strip at the screen's foot in each video frame (about the home indicator's
strip when the tab bar sits on the foot, taller while it floats above an empty band).

**The job fails** when any launch MOVED (`FAIL_ON_MOVED=1`), or when nothing at all could be
measured (then the cause is the harness: the summary's Checks list says where it stopped). Optional
devices (Pro Max, SE, iOS 27) never fail the run.

## Reading a run

- The job summary: `First frame = settled layout: N of M cold launches`, the launches that moved
  and what moved, then a table of every launch (`runs` lists each layout the page drew, as frames ×
  (innerHeight / root height / tab bar bottom and padding / top bar bottom), from the first frame).
- The artifact `ios-simulator-<device>-<attempt>` (kept 7 days): `launches/*.mp4` (one video per
  launch), `screens/`, `metrics.json` (every frame of every launch), `driver.log`.

## Simulator is not iPhone

The Simulator runs Apple's iOS runtime and WebKit on a Mac: the same layout engine and the same
installed-app code paths, and it reproduced the owner's report exactly (the first frames with every
inset 0, and on iOS 26.5 a viewport short of the screen). It is not the phone: no real GPU or
display timing, a Mac's CPU and disk, and its own launch timings. A result here is **Simulator
evidence**; docs/OWNER_CHECKLIST.md item 8 is the iPhone's, and the two are reported apart.

## Known limits of the harness

- AXe sometimes cannot open the simulator's automation session ("Timed out creating the simulator
  remote automation session", "No translation object"), most often on the Xcode 27 image; that
  device then measures nothing and says so.
- A launch after `terminate` can find no page (the web app did not start, or started without the
  proxy's agent); it is listed as `NO PAGE`, not as a pass.
- Turning the phone needs Simulator.app and UI scripting on the runner (Xcode 26 images).
- On the Xcode 27 image (iOS 27) AXe timed out opening the automation session in every run so far,
  even after a reboot, so the installed app's launches there are not measured; Safari's are.
- What the harness does about the rest (18 Dec 2026):
  - AXe cannot read the simulator after the host app opens: the phone is shut down, booted and
    read again once (`rebootedForAxe`).
  - Only an icon whose frame lies on the screen shown is tapped. An icon listed off the screen
    (0 × 0, or past the right edge) is followed by swiping to the next Home Screen page, up to twice.
  - The first tap brings no page: the web app is ended and the icon tapped once more
    (`launchRetried`).
  - The log is closed last, after every other write.

## Results (18 Dec 2026)

The same harness (aa32d4a5) on the fix (run 50199887899) and on `main` with only the harness added
(run 50199890381), every device. Cold relaunch = `terminate` then a tap on the icon, six per device.

| Device | Fix: cold relaunches right | `main`: cold relaunches right |
|---|---|---|
| iPhone 16, iOS 26.5 | 5 of 6 | 0 of 6 |
| Largest iPhone, iOS 26.5 | 5 of 6 | 0 of 6 |
| iPhone SE, iOS 26.5 | 5 of 6 | 0 of 6 |
| iPhone 16, iOS 26.2 | 5 of 6 | 0 of 6 |
| iPhone 16, iOS 27 | not measured (AXe) | not measured (AXe) |

- On the fix, the one relaunch that moved on each device was the first after install: iOS had
  not yet reported the top inset, so the fix learnt it then (top bar 97 → 156 on iPhone 16). On
  `main` every relaunch moved: the tab bar's padding 0 → 34 and the top bar 97 → 156 (SE: 97 → 117).
- The first launch after install and the first launch held sideways move on both, as designed: the
  fix has nothing remembered yet (docs/MOBILE.md).
- Safari: 13 of 15 right on the fix and 11 of 15 on `main`. The moves on both are one frame with
  the tab bar at 695 on an 852-point screen while Safari's toolbar settles (iOS 26.2 and 27), not
  the installed app's issue.
- Earlier runs agree: the fix 5 of 6 on iPhone 16 iOS 26.2 and on SE; `main` 0 of 6 on iOS 26.5
  (48921958311) and 26.2 (48914870278), and 0 of 2 on iOS 27 (the tab bar 793 → 852).
