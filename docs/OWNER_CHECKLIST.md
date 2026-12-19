# The owner's manual check

**The same 17 lines are item 28 of docs/OWNER_ACTIONS.md, the one checklist** (1 Dec 2026); keep the two copies the same.

Only what no automated check can see: real touch and Safari on a real iPhone, the installed app, and Admin Mode, which no automated account may open. Everything else (every page at three widths, the layouts, the security boundaries, the Admin refusals for members, the iPhone sizes in WebKit and Chromium, Leaderboards' 30-day rule, the builds' thresholds) is checked by the Production check after each deploy (docs/LIVE_VALIDATION.md, "What it checks").

**When:** once after a release's Production check has passed (its run in Actions → Production check is green). About 15 minutes. Tick each line; a line that is not as described is not "good": say which line, on which page, and attach a screenshot if you can.

## iPhone, Safari (signed in as yourself)

1. ☐ **Team:** swipe the lineup cards both ways, past Support and past Top. Good: one card at a time, the dots follow, nothing jumps, and an upward swipe still scrolls the page.
2. ☐ **Leaderboards:** on Multikills, tap **Total**, then **Rate**, then the **Penta** heading, then **Performance**. Good: each tap re-ranks the board at once and marks what it sorts by; two lines a player, the kinds in full words; tapping a row opens nothing (its name opens the profile); a player without enough data reads "Too little data" or "14 of 20 games" below the placed.
3. ☐ **Champions:** tap the haste field and type 20, then tap the ⓘ beside it. Good: no page zoom; the keyboard covers neither the field nor the cooldowns; the bubble opens inside the screen and a second tap closes it. (Until the global builds are collected, the builds show one "not collected yet" line, with no win rate to tap.)
4. ☐ **A profile → Champion Stats:** tap a champion, then pull its sheet's header down. Good: the sheet opens with the champion's splash art behind its header and every opponent row reachable by scrolling; the pull closes it, and the list is where you left it.
5. ☐ **Match History:** open a game, scroll within it, then swipe back from the screen's left edge. Good: the page behind does not move, the swipe closes the game, not the whole page, and the game's runes name their stat shards ("Adaptive Force" and so on).
6. ☐ **Turn the phone sideways** on Team and on a profile. Good: one compact bar at the top, no bottom bar, and nothing under the notch or the home indicator.
7. ☐ **Safari's aA → 150% text** on Team, Leaderboards and Match History. Good: names whole, nothing cut off, no sideways scrolling.

## The installed app (Safari → Share → Add to Home Screen)

8. ☐ **Home Screen.** Good: the icon and name are your Branding's, and it opens full screen, clear of the notch and the home indicator. **Cold launch** (11 Dec 2026; *done: you verified it, and the offline page, on your iPhone after reinstalling the app on 19 Dec 2026*): close the app from the app switcher, then open it from the Home Screen, a few times, on Team and on a short page such as Settings. Good: from the first frame the tab bar sits on the screen's bottom edge, with only the home indicator's strip under its icons, and nothing moves or drops into place afterwards; scrolling a short page does not move it by a status bar's height. To start clean, delete the app from the Home Screen and add it again. Its first two launches can still move once, as before the fix (the app learns the screen's edges on them; in the iOS Simulator the first relaunch after install still moved the top bar); judge the third and later launches. A screen recording shows the first frames. If anything still moves on a later launch, say so with the iOS version: docs/MOBILE.md, "The installed app's cold launch". **Offline page** (12 Dec 2026): on a good connection the app should no longer show "You're offline"; if a page does not load it says "This page didn't load" and loads by itself a moment later (docs/MOBILE.md, "The offline page (12 Dec 2026)").
9. ☐ **Sign in inside the app,** close it from the app switcher, reopen it. Good: still signed in.
10. ☐ **After a deploy,** open the app → Admin → System Health → Diagnostics. Good: "build" shows the commit the latest Production check names (no old version).
11. ☐ **Airplane mode on,** then open the app or pull to reload. Good: UNIIVERSE's offline notice, not Safari's error. Back online, the page loads.
12. ☐ **Tap your avatar.** Good: the account screen fills the screen under the status bar; every row and Sign out answer a tap; × closes it with the page unmoved.

## Admin Mode (signed in as the Owner; a computer is fine)

13. ☐ **Switch to Admin Mode,** then open the Dashboard, People, Audit Logs, System Health, Data & Integrations, Branding, Previews, Resources, Settings and Platform Settings (Matchup notes was removed on 1 Dec 2026). Good: each opens with no error screen and with your team's real figures.
14. ☐ **People.** Good: you are the only Owner, and `verify` is under "Kept automatically" with only Deactivate and Delete.
15. ☐ **System Health and Data & Integrations.** Good: no job failing, recent successful runs of the account sync and the tick, the rank schedule in the state you chose, the Global builds card shown as off ("Global builds · Off"), "Ranked year: 2026", "Ability ranges at <patch>" with no warning line, and "Stat shards' names: 9 of 9" from CommunityDragon.
16. ☐ **Audit Logs.** Good: today's entries are there, including your mode switch; nothing you did not do.
17. ☐ **Switch back to Player Mode → Team → Leaderboards.** Good: Team shows with no admin controls left on screen, and the multikill board shows 2×, 3×, 4× and 5× columns, each row's Made equal to their sum.

This list replaces "A real iPhone" in docs/RESPONSIVE.md and the device lines in docs/MOBILE.md, which point here. The other actions only you can take (settings, decisions, readings) are in docs/OWNER_ACTIONS.md.
