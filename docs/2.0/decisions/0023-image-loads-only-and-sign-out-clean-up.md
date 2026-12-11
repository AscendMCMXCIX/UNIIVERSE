# ADR 0023: the image scheme answers image loads only, and sign-out's clean-up says what it left

- **Status:** Accepted, 11 Dec 2026 (phase 7, the fix stage after its exit check). It amends [ADR 0014](0014-desktop-images.md), which says so at the top.
- **Corrected by [ADR 0027](0027-two-sentences-restated-after-the-fixes-review.md)**, 11 Dec 2026, after the review of phase 7's exit fixes (M1-EXIT-1-R1): the second bullet of its Consequences is read as ADR 0027's Decision 1 restates it. The handler refuses a navigation's request if WebView2 gives it one; the Windows runs show that neither the check's server nor the network was asked, not whether the handler was.
- **Risk:** high under [ADR 0020](0020-risk-scaled-review-and-merge-approval.md). The scheme is one of the native surfaces the owner approved as AW6 ([ADR 0021](0021-owner-decisions-11-december.md)). A member's picture fetched for a navigation carries the session's bearer, and members' pictures left on disk after a sign-out are personal data.
- **Settles** two findings of phase 7's exit review: M1-EXIT-1, the defect the exit check found in WebView2 (`docs/2.0/TESTING.md` §4), and M1-NAT-1, a sign-out that left members' pictures in place and said it had moved them.

## Context

**A navigation reached the image handler.** ADR 0014's permission-equivalent counts on ADR 0016's navigation policy to keep a navigation to the scheme away from the handler. In WebView2 it does not. wry registers the scheme's filter (`https://imagecache.localhost/*`) for every resource context, documents included (wry 0.58.2, `src/webview2/mod.rs`). It copies the request's method, address and headers to the handler, but not its resource context. The navigation policy cancels the navigation in NavigationStarting, and the shell answers document requests with a 403 of its own. WebResourceRequested still gave the request to the image handler, which parsed the address and fetched it. In the exit check (run 48780772937), the native check's `imageNavigation` saw the page stay where it was, while the check's server received the request for `server/api/branding/logo-static?v=…` from the shell's own client. For a member's picture, that fetch would carry the session's bearer and keep the picture in the session's folder. On WebKitGTK the policy stops the navigation before the handler is asked. With the policy bypassed by a temporary diagnostic, the handler fetched the address there too (Evidence).

**Sign-out could leave the pictures and say it had moved them.** When the store's first-use scan failed (a cache folder that cannot be written, or a writability probe refused), the store kept no folder at all. Sign-in and sign-out then moved nothing out of `v1/private`, the session folders an earlier run left included, while `Images::signed_in` and `signed_out` reported success. Moving a folder into `trash` was tried once. A failed move was followed by one deletion, with no second try, while a picture's write tries again three times over 350 ms, because Windows refuses a rename while another process holds a file open. Nothing used the result: the commands ignore it, and a development build's note depended on it.

## Decision

**1. The handler answers image loads only.** `Images::serve` refuses every request that does not show it is an image load. The check comes after the window and method checks, and before the handler reads the address or fetches anything. The refusal is an empty 403, as for another window, with the headers every refusal carries (`no-store`, `nosniff`, the sandbox policy). The rule, `images::image_load`, fails closed:

- A request is refused when anything shows a navigation: `Upgrade-Insecure-Requests`, `Sec-Fetch-User`, a `Sec-Fetch-Mode` other than `no-cors` or `cors`, or an `Accept` that begins with `text/html`.
- Otherwise it is served only when it shows an image load: `Sec-Fetch-Dest: image` wherever that header is sent (any other destination is refused), and without it, an `Accept` that begins with `image/`. A request with neither is refused, and so is a header value that is not visible ASCII.

**Why the headers, and not WebView2's resource context.** The context would tell a document from an image on Windows only, and wry does not pass it on. Using it would take a fork of wry, or a second WebResourceRequested handler of the shell's own that answers the scheme's requests before wry's. The headers are there on both platforms, and the rule needs nothing that either platform lacks:

- WebKitGTK gives the handler `Accept: image/webp,video/*;q=0.8,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5` for an image load. For a navigation it gives `Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8` with `Upgrade-Insecure-Requests: 1`. It sends no `Sec-Fetch-*` header. This was recorded in the release shell on Linux.
- Chromium sends `Accept: image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8` for an image, and `text/html,…` with `Upgrade-Insecure-Requests` for a navigation. That WebView2 passes these to the handler is for the native check on Windows to confirm.

**2. Sign-out's clean-up works when the store cannot write, tries again, and says what it left.**

- The store keeps its `image-cache` folder for the clean-up even when the first-use scan failed. Images then pass through, and sign-in and sign-out still move the session folders out of `v1/private`. This holds only when `image-cache` is a real folder: a link in its place is never gone into (R5a). The clean-up goes through no link: `image-cache`, `v1` and `v1/private` must be real folders, and so must `trash` for a move, or the folder is deleted where it is.
- Each folder is moved into `trash`, or deleted where it is when it cannot be moved. Both are tried again after each of the limits' delays (50, 100 and 200 ms), as a write is.
- Sign-in and sign-out count the folders that stay. `Images::signed_in` and `signed_out` return false when any stays, and a development build's note gives the count, never a name, a path or a token. The commands still ignore the result, and nothing reaches the page. What happens to a folder that stays is phase 8's (Consequences).

## What it amends

- **ADR 0014, "What the shell answers":** only the window labelled `main`, only GET, only a request that shows an image load, and only paths its fixed allowlist parses.
- **ADR 0014, "The scheme's permission-equivalent":** the handler's refusal of every request that is not an image load is added. With it, a navigation's request never reaches the handler's fetch. ADR 0016's navigation policy still keeps the page where it is, but the handler no longer counts on it to fetch nothing.
- **ADR 0014, "Storage":** members' pictures are moved out of `v1/private` at sign-out and at another sign-in, even when the store cannot write. A folder still held past the delays stays until the next sign-in or sign-out, which tries it again. It is never served to another session, because a picture is read only from its own session's folder. ADR 0014 said "emptied at sign-out and at another sign-in"; that holds for every folder nothing holds open.

## Alternatives considered

| Alternative | Why not |
|---|---|
| WebView2's resource context (`ICoreWebView2WebResourceRequestedEventArgs::ResourceContext`) | wry does not pass it to the handler. It would take a fork of wry, or the shell's own handler for the scheme's filter ahead of wry's, and it would work on Windows only |
| Refusing only the signs of a navigation, and serving whatever shows none | Fails open: a request of a shape the rule did not foresee would be fetched |
| Registering the scheme's filter for images only | wry registers the filter itself, for every context |
| Counting on the navigation policy alone | In WebView2 it does not keep the request from the handler (run 48780772937) |
| Deleting a held folder's files one by one, or scheduling the deletion for the next restart | A file Windows holds open without delete sharing cannot be deleted either way until it is let go. A later try is phase 8's (Consequences) |

## Consequences

- A request the web view sends without an image's Accept or destination is refused, so its element shows the page's fallback. Every element that loads through the scheme is an image load: an `<img>`, a `<picture>` source, a CSS image, the role icons' masks once D9 allows them. Both engines send those with an image Accept. An engine that changed its Accept would show fallbacks; it would not leak.
- In WebView2, a navigation to an image address still leaves the page where it was, through the navigation policy. Its request is now answered 403 by the handler, which fetches nothing. ADR 0016's "nothing of it reaches the network" holds for the scheme's addresses again once Windows confirms it.
- A session's folder that something holds open past the delays stays in `v1/private` until the next sign-in or sign-out. `trash` is emptied once in the background, with no second try, and the next first-use scan empties what is left. Only a development build learns how many folders stayed. Phase 8 decides how the shell tries again later, and what the member or a log is told, counts only (`docs/2.0/PLAN.md` §8).

## Evidence

In `docs/2.0/PLAN.md` §1's levels. Nothing of it has run on real hardware.

- **Tested locally (Linux).**
  - `cargo test`:
    - `tests/images.rs` has three new cases. A navigation to a server image address (a member's picture and `logo-static`), in six shapes, is refused with no request to the server. A navigation to a Data Dragon address is refused with no network. An image load, as each web view sends it, is still served. Before the fix the first two failed: "the server was asked 2 time(s), 1 with the session's bearer" and "Data Dragon was asked 1 time(s)". The third passed before and after, as a guard against refusing too much.
    - The rule's unit test holds 7 image loads and 26 requests that are not.
    - `Shell::request` now sends the platform's image Accept, as the web view does. Every earlier case passed with it.
  - In the release shell on WebKitGTK, a temporary diagnostic recorded the headers the handler is given. The same diagnostic let the scheme's navigations past the policy. It was removed before the commit. Before the fix, the check's server received the navigation's request for `logo-static`: `imageNavigation` failed as it did on Windows. After the fix, the server saw no request (`imageNavigation`: "requests the server saw 0"), and the other eight image checks passed. The shipped shell keeps the policy, so on Linux the handler is not asked at all.
  - For the clean-up, three tests failed before the fix, for the finding's reasons:
    - a store whose `tmp` refuses new files (made immutable, for root): "sign-in left a folder";
    - a session's folder that refuses changes for 100 ms: "sign-out left a folder";
    - the image state's result with a folder that stays: "sign-in left a folder and said it moved them all".
    All three pass after it. A guard written with them passed before and after: a link at `image-cache`, or at `v1` when the scan could not remove it, is never followed. The note's test, added with the fix, holds that the note gives a count only. Run again without root's overriding capabilities, as an ordinary account such as the Linux runner's sees a folder's mode, the three Unix tests and the guard made their folders refuse by mode alone, and none was skipped.
  - Clippy, as errors, passed on the host and for `x86_64-pc-windows-gnu`.
- **Tested on Windows**, by hand on GitHub's windows-2025 runner with WebView2 158.0.4370.61, in the Desktop run on the check ref `2.0/windows-check/m1-native`, run 48809570850 at `68d5a1d`, without the package checks, and at the phase branch's head in run 48864002641 (the last bullet):
  - The image-load rule in WebView2. `imageNavigation` passed: the page stayed for both forms of the address, the check's server saw no request, and the network was not asked. In run 48780772937, on the same runner image and WebView2, with the same `imageNavigation` step, the server had seen one, sent by the handler. The release shell's other eight image checks passed, and the test shell's Team Hub had the handler fetch its eight Data Dragon images (the run's proxy refused them), so WebView2's image loads pass the rule. The run shows outcomes, not headers: which of the rule's signs WebView2's image loads carry (their `Accept` or `Sec-Fetch-Dest`), and whether WebView2 gave the handler the navigation's request, which the rule refused, or did not ask it this time, are not shown.
  - The held-file test, `sign_out_tries_a_folder_held_open_again_and_reports_one_still_held` (cfg(windows)), passed on its first run, with the rule's unit test and the note's. It holds a file open without delete sharing, lets go within the delays, then holds one past them and expects it reported. It could not be made to fail first on Linux.
  - That run failed on another test. `cargo test` stopped at the lib's window state race test, outside these fixes, so `tests/images.rs` did not run there. Its 34 tests, the three above among them, passed on Windows in run 48829656594 at `14ebb81`, a branch whose shell differs from `68d5a1d`'s only in `window_state.rs`; there `imageNavigation` passed again, and the run failed on a browser spec of the local copy's lifecycle. At the phase branch's head, `7bf171c`, in the fix stage's validation (run 48864002641, with the package checks), `cargo test` passed in full on Windows, `tests/images.rs`'s 34 tests and the held-file test among its 259, and `imageNavigation` passed a third time: the page stayed for both forms of the address, the server saw no request and the network was not asked. The release shell's other eight image checks passed, imageSignOut's last scan among them, which read all 2,143 files once the app had exited and found none holding the picture. That run failed only on the lifecycle spec's case 7, outside these fixes (`docs/2.0/PLAN.md` §8).

## Review

This record follows the settlements of M1-EXIT-1 and M1-NAT-1 from phase 7's exit review. Each fix had one round, and the tests named above failed before it. The review of phase 7's exit fixes, at `7bf171c` (`docs/2.0/PLAN.md` §10), took both among the high-risk fixes, tested locally on Linux. With the rule's check removed from `Images::serve`, both navigation cases of `tests/images.rs` failed, for the reasons above, and the guard passed; three mutations of the clean-up (the scan's clean-up of the root alone, no retries in the move, a folder left reported as none) each failed a test. It closed M1-EXIT-1 and M1-NAT-1, and raised one nit here, M1-EXIT-1-R1: the second bullet of the Consequences said more of WebView2 than the runs show. ADR 0027 restates it.
