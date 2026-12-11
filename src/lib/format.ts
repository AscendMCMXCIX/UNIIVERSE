/*
  Dates as people read them: one time zone and one way of writing a date for the whole
  installation, the same on the server and in every browser. A date written in the reader's own
  locale and time zone differs from the one the server sent whenever the two disagree (an
  Australian browser against a server in UTC, say): the page then fails to hydrate, React throws
  that part away and draws it again, and a game played on a Tuesday morning in Sydney reads as
  Monday. The time zone is the installation's setting (an IANA name, read only by
  time-zone-setting.ts), Sydney by default, home of the OCE server; an unknown name falls back to
  UTC. The setting is read each time a date is written, not once when this module loads, so a zone
  that arrives later (the desktop's, with the server's word) applies from the next date written,
  with no reload; the calendar is built again only when the setting has changed. The words are built
  here from the calendar's numbers, not by the runtime's locale data, which differs between Node
  and browser versions (spaces, am/pm), so every runtime writes exactly the same text.
*/

import { timeZoneSetting } from "./time-zone-setting";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** The calendar of a time zone: the numbers every date here is written from. */
function calendarIn(zone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
}

/**
 * The installation's time zone for a setting, and its calendar: the setting trimmed, Sydney when it
 * is blank or unset, UTC when this runtime's Intl does not know the name.
 */
function installationTimeZone(setting: string | undefined): { zone: string; calendar: Intl.DateTimeFormat } {
  const zone = setting?.trim() || "Australia/Sydney";
  try {
    return { zone, calendar: calendarIn(zone) };
  } catch {
    return { zone: "UTC", calendar: calendarIn("UTC") };
  }
}

/** The zone and calendar in use, with the setting they were built for. */
let state: { setting: string | undefined; zone: string; calendar: Intl.DateTimeFormat } | undefined;

/** The zone and calendar for the setting as it is now: built the first time, and again only when the setting has changed. */
function zoneState(): { zone: string; calendar: Intl.DateTimeFormat } {
  const setting = timeZoneSetting();
  if (!state || state.setting !== setting) state = { setting, ...installationTimeZone(setting) };
  return state;
}

/** The installation's time zone: every date and time on the site is written in it. */
export function displayTimeZone(): string {
  return zoneState().zone;
}

type DateInput = Date | string | number;

/** The calendar day and time of an instant in the installation's time zone; null for no date. */
function clock(date: DateInput): { year: number; month: number; day: number; hour: number; minute: number } | null {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const parts = zoneState().calendar.formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour") % 24, minute: get("minute") };
}

/** The calendar day of an instant in the installation's time zone ({ day: 21, month: "Oct", year: 2026 }). */
export function calendarDay(date: DateInput): { day: number; month: (typeof MONTHS)[number]; year: number } | null {
  const c = clock(date);
  return c ? { day: c.day, month: MONTHS[c.month - 1]!, year: c.year } : null;
}

/** The calendar day of an instant in the installation's time zone as a date input writes it ("2026-10-21"); "" for no date. */
export function isoDay(date: DateInput): string {
  const c = clock(date);
  return c ? `${c.year}-${String(c.month).padStart(2, "0")}-${String(c.day).padStart(2, "0")}` : "";
}

/** The instant a calendar day begins in the installation's time zone (its local midnight). */
function localMidnight(year: number, month: number, day: number): number {
  const guess = Date.UTC(year, month - 1, day);
  const offsetAt = (t: number) => {
    const c = clock(t)!;
    return Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute) - Math.floor(t / 60_000) * 60_000;
  };
  const first = guess - offsetAt(guess);
  const second = guess - offsetAt(first);
  return second;
}

/**
 * The starts of the installation's calendar days (or months) after `from` and up to `to`, as
 * instants: where a chart's day or month ticks go, so each sits on the midnight its label names.
 */
export function localPeriodStarts(from: number, to: number, unit: "day" | "month"): number[] {
  const out: number[] = [];
  const c = clock(from);
  if (!c || to < from) return out;
  let y = c.year;
  let m = c.month;
  let d = unit === "day" ? c.day : 1;
  for (let guard = 0; guard < 4000; guard++) {
    const next = new Date(Date.UTC(y, m - 1 + (unit === "month" ? 1 : 0), d + (unit === "day" ? 1 : 0)));
    y = next.getUTCFullYear();
    m = next.getUTCMonth() + 1;
    d = next.getUTCDate();
    const at = localMidnight(y, m, d);
    if (at > to) break;
    if (at > from) out.push(at);
  }
  return out;
}

/** "21 Oct 2026" for a calendar day as a date input writes it ("2026-10-21"); "—" for anything else. */
export function formatIsoDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month} ${m[1]}` : "—";
}

/** "21 Oct 2026". */
export function formatDate(date: DateInput): string {
  const c = clock(date);
  return c ? `${c.day} ${MONTHS[c.month - 1]} ${c.year}` : "—";
}

/** "21 Oct": a recent date, where the year goes without saying. */
export function formatDayMonth(date: DateInput): string {
  const c = clock(date);
  return c ? `${c.day} ${MONTHS[c.month - 1]}` : "—";
}

/** "Oct": the month of an instant in the installation's time zone (a chart's time axis); "—" for no date. */
export function formatMonth(date: DateInput): string {
  const c = clock(date);
  return c ? MONTHS[c.month - 1]! : "—";
}

/** "3:04 pm": the time of day in the installation's time zone; "—" for no date. */
export function formatTimeOfDay(date: DateInput): string {
  const c = clock(date);
  return c ? `${c.hour % 12 || 12}:${String(c.minute).padStart(2, "0")} ${c.hour < 12 ? "am" : "pm"}` : "—";
}

/**
 * A later instant written against an earlier one, leaving out what the two share: on the same
 * calendar day its time alone ({ day: null, time: "3:04 pm" }), in the same year its day and month
 * too ("21 Oct"), else its full date ("2 Jan 2027"). Ranked progress's readings say this way when a
 * reading was last confirmed, under the instant it was first read.
 */
export function formatDateTimeAfter(date: DateInput, earlier: DateInput): { day: string | null; time: string } {
  const time = formatTimeOfDay(date);
  if (isoDay(date) === isoDay(earlier)) return { day: null, time };
  return { day: calendarDay(date)?.year === calendarDay(earlier)?.year ? formatDayMonth(date) : formatDate(date), time };
}

/** "21 Oct 2026, 3:04 pm". */
export function formatDateTime(date: DateInput): string {
  const c = clock(date);
  if (!c) return "—";
  return `${c.day} ${MONTHS[c.month - 1]} ${c.year}, ${c.hour % 12 || 12}:${String(c.minute).padStart(2, "0")} ${c.hour < 12 ? "am" : "pm"}`;
}

/**
 * "3m ago". In a client component, show it through RelativeTime or useNow
 * (components/ui/relative-time.tsx): the server's clock and the browser's rarely agree to the minute.
 */
export function timeAgo(date: Date | string | null | undefined, now = new Date()): string {
  if (!date) return "never";
  const d = typeof date === "string" ? new Date(date) : date;
  const diff = Math.max(0, now.getTime() - d.getTime());
  const m = Math.floor(diff / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  const days = Math.floor(h / 24);
  return `${days}d ago`;
}

export function percent(value: number, digits = 1): string {
  return `${(value * 100).toFixed(digits)}%`;
}

/** A likely range of shares as whole percents, with an en dash: "43–64%" (the low end never above the high one). */
export function percentRange(low: number, high: number): string {
  const lo = Math.round(Math.min(low, high) * 100);
  const hi = Math.round(Math.max(low, high) * 100);
  return `${lo}–${hi}%`;
}

export function signedPoints(value: number, digits = 1): string {
  const pts = value * 100;
  return `${pts >= 0 ? "+" : ""}${pts.toFixed(digits)}`;
}

/** A game's LP change as a match card writes it: "+24 LP", "−21 LP" (a true minus sign), "0 LP". */
export function formatLpChange(delta: number): string {
  const n = Math.round(delta);
  return `${n > 0 ? "+" : n < 0 ? "\u2212" : ""}${Math.abs(n)} LP`;
}

/** A whole number with thousands separators, written the same in every browser ("12,345"). */
export function formatCount(value: number): string {
  return Math.round(value).toLocaleString("en");
}

/** "1st", "2nd", "3rd", "4th", "11th", "21st", "1,001st": a place in words ("Tied for 4th"), the same on the server and in every browser. */
export function formatOrdinal(n: number): string {
  const whole = Math.round(n);
  const last2 = Math.abs(whole) % 100;
  const suffix = last2 >= 11 && last2 <= 13 ? "th" : (["th", "st", "nd", "rd"][Math.abs(whole) % 10] ?? "th");
  return `${formatCount(whole)}${suffix}`;
}

/** A number with exactly `digits` decimals and thousands separators ("1,234.5"). */
export function formatNumber(value: number, digits: number): string {
  return value.toLocaleString("en", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** A figure that can fall either side of zero, with `digits` decimals: "+12.4", "−3.1" (a true minus sign), and "0.0" for anything that rounds to zero. */
export function formatSigned(value: number, digits: number): string {
  const text = formatNumber(Math.abs(value), digits);
  if (Number(Math.abs(value).toFixed(digits)) === 0) return text;
  return `${value > 0 ? "+" : "\u2212"}${text}`;
}

/** Gold and damage as a scoreboard writes them, in thousands with one decimal: "12.4k"; the whole number below 1,000. */
export function formatKilo(value: number): string {
  return Math.abs(value) >= 1000 ? `${(value / 1000).toFixed(1)}k` : formatCount(value);
}

/** A large count shortened for a tight space: "1.2M", "45K", or the whole number below 10,000. */
export function formatCompactCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${Math.round(value / 1000)}K`;
  return formatCount(value);
}

/**
 * Seconds as a cooldown is written: as many decimals as the number has, up to four ("8", "8.5",
 * "0.25", "0.3125": a checked value is never rounded into another), with the decimal point and
 * separators of every other number on the site; "—" for a value that is not a number.
 */
export function formatSeconds(value: number): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en", { maximumFractionDigits: 4 }) : "—";
}

/**
 * Values at each rank, as Champion Intel writes them, `unit` after the last ("s", "%", or nothing):
 * "25 / 35 / 45%"; a single value "40%"; the same value at every rank once, "40% at every rank", or
 * "40%" when `per` is null. "s" follows its number after a no-break space ("8 / 7 / 6 s"), so a
 * line never ends between them. `per` names the steps: "rank", or "level" for a passive that changes
 * with the champion's level. "—" when there is no number (an empty list, or a value that is not a
 * non-negative number): nothing is guessed.
 */
export function formatPerRank(values: readonly number[], unit: "s" | "%" | "", per: "rank" | "level" | null = "rank"): string {
  if (!Array.isArray(values) || values.length === 0 || values.some((v) => typeof v !== "number" || !Number.isFinite(v) || v < 0)) return "—";
  const suffix = unit === "s" ? "\u00a0s" : unit;
  if (values.length === 1) return `${formatSeconds(values[0]!)}${suffix}`;
  if (values.every((v) => v === values[0])) return `${formatSeconds(values[0]!)}${suffix}${per ? ` at every ${per}` : ""}`;
  return `${values.map(formatSeconds).join(" / ")}${suffix}`;
}
