"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { AuditEntry } from "@/server/audit/log";
import { loadOlderAuditAction } from "@/server/actions/audit";
import { AUDIT_CATEGORIES } from "@/domain/audit";
import { auditDetailsSentence, auditSentence } from "@/domain/audit-sentence";
import { FilterBar, FilterField } from "@/components/ui/filter-bar";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { RelativeTime } from "@/components/ui/relative-time";
import { NOTHING_SAID, PagedFooter, keepSaid, rangeText, rangeWords, usePagedRows, type PagedWords, type RowProps, type Said } from "@/components/ui/paged-list";
import { WorkspaceCard, WorkspaceSection, useWorkspaceMarks } from "@/components/ui/workspace";
import { formatDate, formatTimeOfDay } from "@/lib/format";
import { cn } from "@/lib/cn";

export interface AuditFilterValues {
  category: string | null;
  person: string | null;
  from: string | null;
  to: string | null;
}

/**
 * When an entry was made, in the row's own words: "21 Oct 2026, 3:04 pm · 12d ago". The date and
 * time are written out, not left to a hover title that touch screens cannot reach (§6 row 7.3j).
 */
export function AuditWhen({ at }: { at: Date }) {
  return (
    <span data-testid="audit-when">
      {/* Three pieces that never break inside, so at large text on a narrow phone a line ends between them, never inside a date. */}
      <time dateTime={Number.isNaN(at.getTime()) ? undefined : at.toISOString()}>
        <span className="whitespace-nowrap">{formatDate(at)},</span> <span className="whitespace-nowrap">{formatTimeOfDay(at)}</span>
      </time>
      {" · "}
      <RelativeTime date={at} className="whitespace-nowrap tabular-nums" />
    </span>
  );
}

/** One entry as a sentence, then its date and time in words (and how long ago), then its details. A paged list's row takes its `rowProps`. */
export function AuditRow({ entry, rowProps, className }: { entry: AuditEntry; rowProps?: RowProps; className?: string }) {
  const at = new Date(entry.at);
  const details = auditDetailsSentence(entry.details);
  return (
    <li {...rowProps} className={cn("min-w-0 py-2 text-sm [overflow-wrap:anywhere]", className)} data-testid="admin-activity-row">
      <span className="block text-fg">{auditSentence(entry)}</span>
      <span className="block text-xs text-fg-subtle">
        <AuditWhen at={at} />
        {details ? <span data-testid="audit-details">{` · ${details}`}</span> : null}
      </span>
    </li>
  );
}

const ENTRY_WORDS: PagedWords = { one: "entry", many: "entries" };
const entryKey = (e: AuditEntry) => String(e.id);
/** What the range and its words add while older entries are still to load (their count is not known: the log is read by keyset). */
const MORE_OLDER = "more older";

/*
  Audit Logs (the overhaul's S9b): filters by person, category and date in the address (replaced),
  entries as sentences, loaded by keyset 50 at a time (the page's first 50, then the next 50 after
  the last one loaded: loadOlderAuditAction).

  On a desktop window (the one-screen workspace, docs/RESPONSIVE.md, "One-screen desktop pages",
  Audit Logs) the filters, then one card holding the page of entries that fit the window (paged by
  their own heights: a sentence or its details may wrap), the range and the pager at its foot. The
  pages run over the entries loaded; while older ones remain, the range says so ("13–24 of 50 · more
  older") and Next stays enabled on the last page. The next 50 are asked for as the reader turns to the
  page before the last (Next, PageDown, End), so the last is whole when reached; Next (or PageDown) on
  the last page loads them, or waits for those on their way, then shows the page holding the first of
  them. Elsewhere (phones, tablets, short windows) the page is as before: every entry loaded, one under
  the other, and Load older under them.
*/
export function AuditLog({ entries: first, more: firstMore, filters, people, cap = null }: { entries: AuditEntry[]; more: boolean; filters: AuditFilterValues; people: Array<{ id: string; name: string }>; /** A browser test's cap on the entries a page (rowsPerPageCap). */ cap?: number | null }) {
  const router = useRouter();
  const [older, setOlder] = React.useState<AuditEntry[]>([]);
  const [more, setMore] = React.useState(firstMore);
  const [busy, setBusy] = React.useState(false);
  const [pending, start] = React.useTransition();
  const entries = React.useMemo(() => [...first, ...older], [first, older]);
  const marks = useWorkspaceMarks();
  const paged = marks.paged;
  const set = (key: keyof AuditFilterValues, value: string | null) => {
    const q = new URLSearchParams();
    const next = { ...filters, [key]: value || null };
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
    setOlder([]);
    start(() => router.replace(`/admin/audit${q.size ? `?${q}` : ""}`, { scroll: false }));
  };
  const active = Object.values(filters).filter(Boolean).length;

  // The next 50 after the last entry loaded, one request at a time (asked again while it is on its way, the same one): the entries loaded, or null.
  const loading = React.useRef<Promise<AuditEntry[] | null> | null>(null);
  const loadOlder = (): Promise<AuditEntry[] | null> => {
    if (loading.current) return loading.current;
    const last = entries.at(-1);
    if (!last) return Promise.resolve(null);
    setBusy(true);
    const run = (async () => {
      try {
        const r = await loadOlderAuditAction({ ...filters }, { at: new Date(last.at).toISOString(), id: last.id });
        if (!r.ok) {
          toast.error("Could not load older entries", { description: r.error });
          return null;
        }
        setOlder((cur) => [...cur, ...r.data.entries]);
        setMore(r.data.more);
        return r.data.entries;
      } catch {
        toast.error("Could not load older entries");
        return null;
      } finally {
        loading.current = null;
        setBusy(false);
      }
    })();
    loading.current = run;
    return run;
  };

  // The first of the entries loaded by Next or PageDown on the last page: its page is shown (usePagedRows' `selected`), then let go.
  const [want, setWant] = React.useState<string | null>(null);
  // That page's range, read out as a turn the reader makes is (the Pager's live words).
  const [said, setSaid] = React.useState<Said>(NOTHING_SAID);
  const barRef = React.useRef<HTMLDivElement>(null);
  const listRef = React.useRef<HTMLUListElement>(null);
  const footRef = React.useRef<HTMLDivElement>(null);
  const cardRef = React.useRef<HTMLElement>(null);
  const list = usePagedRows<AuditEntry>({
    rows: entries,
    // Rows of several heights (a long sentence, or its details, on two lines): the pages cut over the whole list by the rows'
    // own heights (useRowBreaks), so a walk never repeats or skips an entry. Older entries loaded add to the end: the pages
    // before the last stay as they were.
    mode: "cumulative",
    active: paged,
    listRef,
    footRef,
    cardRef,
    keyOf: entryKey,
    words: ENTRY_WORDS,
    testId: "audit",
    region: "audit",
    label: "Audit log pages",
    probeRem: 3.25,
    lastLess: 1,
    // The filters above the card: a wrap there moves the list's top.
    observe: () => [barRef.current],
    cap,
    selected: want,
  });
  const lastPage = list.paged && list.page >= list.pages;
  const wantAt = want === null ? -1 : entries.findIndex((e) => entryKey(e) === want);
  // Its page shown, once the pages are cut again for the entries loaded (a cumulative list measures new rows first): let go, so
  // later loads and resizes keep the page as usual, and its range is read out (decided during render, as the list's page is).
  if (want !== null && (wantAt < 0 || !list.paged || (!list.measuring && list.range && list.page === list.pageOf(wantAt)))) {
    setWant(null);
    if (list.paged && list.range) setSaid({ text: rangeWords(ENTRY_WORDS, list.range.from, list.range.to, entries.length), page: list.page });
  }
  const live = list.live || keepSaid(said, list.page).text;

  // Next (or PageDown, `focus`: the first of them focused) on the last page while older entries remain: they load (or the load
  // already on its way is waited for), then the page holding the first of them is shown.
  const onward = async (focus: boolean) => {
    const loaded = await loadOlder();
    const firstLoaded = loaded?.[0];
    if (!firstLoaded) return;
    setWant(entryKey(firstLoaded));
    if (focus) list.focusKey(entryKey(firstLoaded));
  };
  // Ahead of the reader: the next 50 asked for as they turn to the page before the last (or the last), so the last page they reach is whole.
  const ahead = (p: number) => {
    if (more && p >= list.pages - 1) void loadOlder();
  };

  const pager = {
    ...list.pagerProps,
    more: list.paged && more,
    onPage: (p: number) => {
      if (p > list.pages && more) return void onward(false);
      list.turn(p);
      ahead(p);
    },
    range: more ? (
      <>
        {rangeText(ENTRY_WORDS, list.range, list.pages, entries.length)} · {MORE_OLDER}
      </>
    ) : (
      list.pagerProps.range
    ),
    widest: `${list.pagerProps.widest}${more ? ` · ${MORE_OLDER}` : ""}`,
    live: live && more ? `${live}, ${MORE_OLDER}` : live,
  };
  const onListKeyDown = (e: React.KeyboardEvent) => {
    const plain = !e.altKey && !e.ctrlKey && !e.metaKey;
    // PageDown on the last page while older entries remain: they load, and the focus goes to the first of them.
    if (e.key === "PageDown" && plain && lastPage && more) {
      e.preventDefault();
      void onward(true);
      return;
    }
    list.onListKeyDown(e);
    if (plain && list.paged && (e.key === "PageDown" || e.key === "End")) ahead(e.key === "End" ? list.pages : list.page + 1);
  };

  const summary = [filters.category ? AUDIT_CATEGORIES[filters.category as keyof typeof AUDIT_CATEGORIES]?.label : "Everything", filters.person ? people.find((p) => p.id === filters.person)?.name : null, filters.from || filters.to ? "chosen dates" : null].filter(Boolean).join(" · ");
  const empty = active ? "Nothing recorded with these filters." : "Nothing recorded yet.";
  return (
    <WorkspaceSection as="div" marks={marks} label="Audit log">
      <div ref={barRef}>
        <FilterBar summary={summary} activeCount={active} resetHref="/admin/audit" pending={pending} testId="audit-filters">
          <FilterField label="Category" htmlFor="audit-category">
            <Select id="audit-category" value={filters.category ?? ""} onValueChange={(v) => set("category", v)} data-testid="audit-category" options={[{ value: "", label: "All categories" }, ...Object.entries(AUDIT_CATEGORIES).map(([key, c]) => ({ value: key, label: c.label }))]} />
          </FilterField>
          <FilterField label="Person" htmlFor="audit-person">
            <Select id="audit-person" value={filters.person ?? ""} onValueChange={(v) => set("person", v)} data-testid="audit-person" options={[{ value: "", label: "Everyone" }, ...people.map((p) => ({ value: p.id, label: p.name }))]} />
          </FilterField>
          <FilterField label="From" htmlFor="audit-from" labelBeside>
            <Input id="audit-from" type="date" value={filters.from ?? ""} onChange={(e) => set("from", e.target.value)} data-testid="audit-from" />
          </FilterField>
          <FilterField label="To" htmlFor="audit-to" labelBeside>
            <Input id="audit-to" type="date" value={filters.to ?? ""} onChange={(e) => set("to", e.target.value)} data-testid="audit-to" />
          </FilterField>
        </FilterBar>
      </div>

      {/* The flow's list (drawn until the page knows it is in the workspace, and not in the workspace's window before then: its card stands in its place). */}
      {!paged ? (
        <>
          <section className="rounded-card border border-border bg-surface px-3 sm:px-4 ws:hidden" data-testid="admin-activity">
            {entries.length ? (
              <ul className="divide-y divide-border">
                {entries.map((e) => (
                  <AuditRow key={e.id} entry={e} />
                ))}
              </ul>
            ) : (
              <p className="py-4 text-sm text-fg-muted">{empty}</p>
            )}
          </section>
          {more ? (
            <div className="flex justify-center ws:hidden">
              <Button variant="outline" onClick={() => void loadOlder()} disabled={busy} data-testid="audit-load-older">
                {busy ? "Loading…" : "Load older"}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}

      {/* The workspace's list: one card as tall as its page of entries (those that fit the window), the range and the pager under them. Drawn in the workspace only; its rows once the page has measured them. */}
      <WorkspaceCard ref={cardRef} {...list.regionProps} as="section" className="hidden" testId={paged ? "admin-activity" : undefined}>
        {paged ? (
          entries.length ? (
            <ul ref={listRef} {...list.listProps} onKeyDown={onListKeyDown} className="divide-y divide-border" data-testid="audit-list">
              {list.shown.map((e) => (
                <AuditRow key={e.id} entry={e} rowProps={list.rowProps(e)} className="px-3 sm:px-4" />
              ))}
            </ul>
          ) : (
            <p className="px-3 py-4 text-sm text-fg-muted sm:px-4">{empty}</p>
          )
        ) : null}
        {entries.length ? <PagedFooter footRef={footRef} pager={pager} testId={list.footTestId} /> : null}
      </WorkspaceCard>
    </WorkspaceSection>
  );
}
