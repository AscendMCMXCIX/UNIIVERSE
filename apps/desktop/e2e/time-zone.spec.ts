import { expect, test, type Page } from "@playwright/test";
import { formatDateTime } from "../../../src/lib/format";
import { start } from "./helpers";

/*
  The installation's time zone on the device. The web reads it from its own environment
  (src/lib/time-zone-setting.ts); the device takes it from the server's facts instead
  (src/platform/time-zone-setting.ts), which the test flavor's ?zone= stands in for. Every date on a
  page is written by the web's own format.ts, so a page on the device must write exactly what the
  web writes with its variable set the same way: Sydney when the server names no zone, the named
  zone, and UTC for a name no Intl knows.

  The dates sampled are the RelativeTime hovers (title: formatDateTime) of the Riot accounts tab,
  "Updated 3h ago", one per account. The expected text is computed here, in the test's own process,
  by the web's formatDateTime with the variable set as the server would have it.
*/

const VARIABLE = "NEXT_PUBLIC_UNIIVERSE_TIME_ZONE";

/** The web's formatDateTime for an instant, with the installation's variable set to a zone (undefined: unset). */
function webDateTime(instant: string, zone: string | undefined): string {
  const before = process.env[VARIABLE];
  if (zone === undefined) delete process.env[VARIABLE];
  else process.env[VARIABLE] = zone;
  try {
    return formatDateTime(new Date(instant));
  } finally {
    if (before === undefined) delete process.env[VARIABLE];
    else process.env[VARIABLE] = before;
  }
}

/** Every relative time's instant and hover on the accounts tab, once its accounts are shown. */
async function sampledTimes(page: Page): Promise<{ instant: string; title: string }[]> {
  const times = page.locator("main time[title]");
  await expect(times.first()).toBeVisible();
  const sampled = await times.evaluateAll((list) => list.map((t) => ({ instant: t.getAttribute("datetime") ?? "", title: t.getAttribute("title") ?? "" })));
  expect(sampled.length).toBeGreaterThan(0);
  for (const { instant } of sampled) expect(Number.isNaN(Date.parse(instant)), `"${instant}" is an instant`).toBe(false);
  return sampled;
}

/** Each case: the server's zone (as ?zone= stands in for it), and the zone the web writes dates in for it. */
const CASES: { name: string; zone: string | undefined; writtenIn: string }[] = [
  { name: "with no zone from the server, dates are written in Sydney", zone: undefined, writtenIn: "Australia/Sydney" },
  { name: "with America/New_York from the server, dates are written in New York", zone: "America/New_York", writtenIn: "America/New_York" },
  { name: "with a zone no Intl knows from the server, dates are written in UTC", zone: "Not/AZone", writtenIn: "UTC" },
];

for (const { name, zone, writtenIn } of CASES) {
  test(name, async ({ page }) => {
    await start(page, zone === undefined ? "/overview/accounts" : `/overview/accounts?zone=${zone}`, /Demo ADC/);
    for (const { instant, title } of await sampledTimes(page)) {
      expect(title, `the hover of ${instant}`).toBe(webDateTime(instant, zone));
      expect(webDateTime(instant, zone), `the web's text for ${instant}, in ${writtenIn}`).toBe(webDateTime(instant, writtenIn));
      // A device that ignored the server's zone would write Sydney's text, which differs from this
      // zone's for the instants sampled: the first check would see it.
      if (zone !== undefined) expect(webDateTime(instant, zone), `${instant} in ${writtenIn} and in Sydney`).not.toBe(webDateTime(instant, undefined));
    }
  });
}
