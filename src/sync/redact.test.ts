import { describe, expect, it } from "vitest";
import { describeAccountSync } from "@/domain/account-status";
import { holds, type AudienceSets } from "./audience";
import { EPOCH, MULTIKILL_RATES_KEY, replicatedTable, storedTable, type TableRule } from "./catalogue";
import { redactRow, type Row } from "./redact";
import { isStandInValue, STAND_IN_FORM } from "./rules";

/*
  redactRow (catalogue-privacy.md §3.3, §3.4): each rule kind and reduction, the stand-in check, and
  the two properties both sides rely on: applied to its own output it changes nothing, and applied
  with narrower sets to what wider sets gave it gives what the narrower sets give the server's row.
*/

const rule = (name: string): TableRule => storedTable(name)!;

const NONE: AudienceSets = { userId: "u-viewer", self: null, admin: false, rights: [], roster: [], kept: [], directory: [], stats: [], coPlayers: [], linked: [], accounts: [], coAccounts: [] };
const sets = (fields: Partial<AudienceSets>): AudienceSets => ({ ...NONE, ...fields });

/** A stand-in's form, for the server's mode in these tests (the real ones are HMACs, src/server/sync/stand-in.ts). */
const fakeStandIn = (puuid: string) => `~1.${Buffer.from(puuid).toString("base64url").padEnd(22, "A").slice(0, 22)}`;

describe("multikillRates", () => {
  const settings = rule("app_settings");
  const stored = () => ({
    format: 3,
    clearedAt: "2026-12-02T10:11:12.000Z",
    generation: 2,
    seasons: {
      "2026": { format: 3, season: 2026, computedAt: "2026-12-01T00:00:00.000Z", rows: [{ champion: "Ahri", n: 4 }], own: { a: [{ n: 1 }], b: [{ n: 2 }], x: [{ n: 3 }] }, matches: { a: 10, b: 4, x: 7 } },
      "2025": { format: 3, season: 2025, rows: [], own: { a: [], x: [] }, matches: { a: 1 } },
    },
  });
  const row = (): Row => ({ key: MULTIKILL_RATES_KEY, value: stored(), updated_at: "2026-12-02T10:11:12.000Z" });
  const holder = sets({ rights: ["view-teammate-stats"], stats: ["a", "b", "c"] });

  it("drops clearedAt, generation and every season's matches", () => {
    const value = redactRow(settings, row(), { sets: holder })!.value as Record<string, unknown>;
    expect(value).not.toHaveProperty("clearedAt");
    expect(value).not.toHaveProperty("generation");
    for (const season of Object.values(value.seasons as Record<string, Record<string, unknown>>)) expect(season).not.toHaveProperty("matches");
    expect(JSON.stringify(value)).not.toContain("2026-12-02T10:11:12");
  });

  it("keeps the own keys in St and drops the others", () => {
    const value = redactRow(settings, row(), { sets: holder })!.value as { seasons: Record<string, { own: Record<string, unknown> }> };
    expect(Object.keys(value.seasons["2026"]!.own).sort()).toEqual(["a", "b"]);
    expect(Object.keys(value.seasons["2025"]!.own)).toEqual(["a"]);
    expect(value.seasons["2026"]!.own.a).toEqual([{ n: 1 }]);
  });

  it("adds no key for a member of St who has no entry", () => {
    const value = redactRow(settings, row(), { sets: holder })!.value as { seasons: Record<string, { own: Record<string, unknown> }> };
    for (const season of Object.values(value.seasons)) expect(season.own).not.toHaveProperty("c");
  });

  it("sends the rest as stored", () => {
    const value = redactRow(settings, row(), { sets: holder })!.value as { format: number; seasons: Record<string, Record<string, unknown>> };
    expect(value.format).toBe(3);
    expect(value.seasons["2026"]!.rows).toEqual([{ champion: "Ahri", n: 4 }]);
    expect(value.seasons["2026"]!.computedAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("applied twice equals applied once", () => {
    const once = redactRow(settings, row(), { sets: holder })!;
    expect(redactRow(settings, once, { sets: holder })).toEqual(once);
  });

  it("sets updated_at to the epoch for this key only", () => {
    expect(redactRow(settings, row(), { sets: holder })!.updated_at).toBe(EPOCH);
    const branding: Row = { key: "branding", value: { name: "Team", clearedAt: "kept", generation: 1, seasons: { x: { matches: 1 } } }, updated_at: "2026-12-02T10:11:12.000Z" };
    expect(redactRow(settings, branding, { sets: holder })).toEqual(branding);
  });

  it("narrowing a held row equals redacting the stored row with the narrower St", () => {
    const wide = sets({ admin: true, stats: ["a", "b", "x"] });
    const held = redactRow(settings, row(), { sets: wide })!;
    expect(redactRow(settings, held, { sets: holder })).toEqual(redactRow(settings, row(), { sets: holder }));
  });
});

describe("the other reductions", () => {
  const accounts = rule("riot_accounts");
  const backfill = {
    season: 2026,
    startedAt: "2026-01-09T00:00:00.000Z",
    completedAt: null,
    queues: { "420": { offset: 120, done: true, checkedAt: "2026-12-01T00:00:00.000Z" }, "440": { offset: 33, done: false, rescan: true } },
    previous: { season: 2025, completedAt: "2025-12-30T00:00:00.000Z", queues: { "420": { offset: 900, done: true } } },
  };
  const account: Row = { id: "acc-1", player_id: "p-1", owner_type: "player", label: "alt", sync_status: "ok", history_backfill: backfill };

  it("historyBackfill: L gets the season's collection summed over its queues, everyone else NULL", () => {
    const linked = sets({ linked: ["acc-1"] });
    expect(redactRow(accounts, account, { sets: linked })!.history_backfill).toEqual({
      season: 2026,
      startedAt: "2026-01-09T00:00:00.000Z",
      completedAt: null,
      queues: { all: { offset: 153, done: false } },
      previous: { season: 2025, completedAt: "2025-12-30T00:00:00.000Z", queues: {} },
    });
    expect(redactRow(accounts, account, { sets: sets({ coAccounts: ["acc-1"] }) })!.history_backfill).toBeNull();
  });

  it("historyBackfill: the account's sync line reads the same from the summary as from the stored value", () => {
    const summary = redactRow(accounts, account, { sets: sets({ linked: ["acc-1"] }) })!.history_backfill as typeof backfill;
    const facts = (history: typeof backfill) => describeAccountSync({ syncStatus: "ok", syncError: null, lastSyncAt: new Date("2026-12-20T10:00:00Z"), puuid: "~1.x", history }, new Date("2026-12-20T11:00:00Z"));
    expect(facts(summary)).toEqual(facts(backfill));
  });

  it("setupDone: self gets the time, everyone else NULL when NULL and the epoch otherwise", () => {
    const users = rule("users");
    const user = (setup: string | null): Row => ({ id: "u-1", player_id: "p-1", setup_completed_at: setup });
    expect(redactRow(users, user("2026-05-01T00:00:00.000Z"), { sets: sets({ self: "p-1" }) })!.setup_completed_at).toBe("2026-05-01T00:00:00.000Z");
    expect(redactRow(users, user("2026-05-01T00:00:00.000Z"), { sets: sets({ roster: ["p-1"] }) })!.setup_completed_at).toBe(EPOCH);
    expect(redactRow(users, user(null), { sets: sets({ roster: ["p-1"] }) })!.setup_completed_at).toBeNull();
  });

  it("demoMark: L gets the label and the sync state; everyone else keeps demo and gets the rule's value otherwise", () => {
    const outside = sets({ coAccounts: ["acc-1"] });
    expect(redactRow(accounts, account, { sets: sets({ linked: ["acc-1"] }) })).toMatchObject({ label: "alt", sync_status: "ok" });
    expect(redactRow(accounts, { ...account, label: "main" }, { sets: outside })).toMatchObject({ label: "alt", sync_status: "never" });
    expect(redactRow(accounts, { ...account, label: "demo", sync_status: "demo" }, { sets: outside })).toMatchObject({ label: "demo", sync_status: "demo" });
  });

  it("publicLinks: the member gets every link, R, K and D the public ones, a co-player none", () => {
    const players = rule("players");
    const links = { youtube: { value: "a", public: true }, twitch: { value: "b", public: false }, discord: { value: "c", show: "public" } };
    const profile: Row = { id: "p-1", social_links: links };
    expect(redactRow(players, profile, { sets: sets({ self: "p-1" }) })!.social_links).toEqual(links);
    for (const set of ["roster", "kept", "directory"] as const) {
      expect(redactRow(players, profile, { sets: sets({ [set]: ["p-1"] }) })!.social_links, set).toEqual({ youtube: links.youtube, discord: links.discord });
    }
    expect(redactRow(players, { ...profile, social_links: { twitch: links.twitch } }, { sets: sets({ roster: ["p-1"] }) })!.social_links).toBeNull();
    expect(redactRow(players, profile, { sets: sets({ coPlayers: ["p-1"] }) })!.social_links).toBeNull();
  });
});

describe("column rules", () => {
  it("sends a column to the sets its rule names, tested on the player, the account or the user, and the fallback to everyone else", () => {
    const users = rule("users");
    const user: Row = { id: "u-1", player_id: "p-1", username: "member", display_name: "Member", role: "owner", is_admin: true };
    expect(redactRow(users, user, { sets: sets({ self: "p-1" }) })).toMatchObject({ username: "member", display_name: "Member", role: "owner", is_admin: true });
    expect(redactRow(users, user, { sets: sets({ admin: true, roster: ["p-1"], directory: ["p-1"] }) })).toMatchObject({ username: "@u-1", display_name: "", role: "player", is_admin: false });

    const accounts = rule("riot_accounts");
    const account: Row = { id: "acc-1", player_id: "p-1", game_name: "Name", tag_line: "TAG", tier: "GOLD", sync_error: "Name#TAG not found" };
    expect(redactRow(accounts, account, { sets: sets({ coAccounts: ["acc-1"] }) })).toMatchObject({ game_name: "Name", tag_line: "TAG", tier: null, sync_error: null });
    expect(redactRow(accounts, account, { sets: sets({ stats: ["p-1"], linked: ["acc-1"], accounts: ["acc-1"] }) })).toMatchObject({ game_name: "~acc-1", tag_line: "", tier: "GOLD", sync_error: null });
    expect(redactRow(accounts, account, { sets: sets({ directory: ["p-1"] }) })).toMatchObject({ game_name: "Name", tag_line: "TAG", tier: null, sync_error: "Name#TAG not found" });

    const bookmarks = rule("team_bookmarks");
    const mark: Row = { id: "b-1", player_id: "p-1", created_by_user_id: "u-viewer" };
    expect(redactRow(bookmarks, mark, { sets: NONE })!.created_by_user_id).toBe("u-viewer");
    expect(redactRow(bookmarks, { ...mark, created_by_user_id: "u-other" }, { sets: sets({ admin: true, self: "p-1" }) })!.created_by_user_id).toBeNull();
  });

  it("gives a profile's other fields to R, K, D and self, and a co-player only its name, team and membership", () => {
    const players = rule("players");
    const profile: Row = { id: "p-1", team_id: "t-1", display_name: "Member", team_member: true, archived_at: null, primary_role: "MID", additional_roles: ["TOP"], group: "main", sort_order: 3, created_at: "2026-02-01T00:00:00.000Z", updated_at: "2026-02-02T00:00:00.000Z", riot_id: "Member#EUW" };
    expect(redactRow(players, profile, { sets: sets({ directory: ["p-1"] }) })).toMatchObject({ primary_role: "MID", additional_roles: ["TOP"], sort_order: 3, riot_id: null, updated_at: "2026-02-02T00:00:00.000Z" });
    expect(redactRow(players, profile, { sets: sets({ coPlayers: ["p-1"] }) })).toMatchObject({ display_name: "Member", team_member: true, primary_role: null, additional_roles: [], group: "main", sort_order: 0, created_at: EPOCH, updated_at: EPOCH, riot_id: null });
    expect(redactRow(players, profile, { sets: sets({ self: "p-1" }) })!.riot_id).toBe("Member#EUW");
  });

  it("gives every column it never sends its fallback, whatever arrives, and drops a column it does not know", () => {
    const players = rule("players");
    const out = redactRow(players, { id: "p-1", notes: "private", public_profile: true, public_name: "Name", invented: 1 }, { sets: sets({ self: "p-1", admin: true }) })!;
    expect(out).toMatchObject({ notes: "", public_profile: false, public_name: null });
    expect(out).not.toHaveProperty("invented");
    const users = redactRow(rule("users"), { id: "u-1", player_id: "p-1" }, { sets: sets({ self: "p-1" }) })!;
    expect(users).toMatchObject({ password_hash: null, must_change_password: false, access_groups: [], certification: null, created_at: EPOCH });
    const brand = redactRow(rule("brand_assets"), { kind: "logo", content_type: "image/png", data: "\\x89504e47", width: 64, height: 64, animated: false }, { sets: NONE })!;
    expect(brand).toMatchObject({ kind: "logo", content_type: "", data: "\\x", width: null, height: null, animated: false });
  });

  it("is idempotent, and narrowing what wider sets gave equals redacting the stored row with the narrower sets", () => {
    const rows: Array<[string, Row]> = [
      ["players", { id: "p-1", team_id: "t", display_name: "A", team_member: true, archived_at: null, primary_role: "MID", additional_roles: ["TOP"], group: "main", sort_order: 1, created_at: "2026-02-01T00:00:00.000Z", featured_champion_id: "Ahri", featured_skin_num: 2, card_accent: "#fff", card_style: { a: 1 }, card_banner_version: 3, updated_at: "2026-02-02T00:00:00.000Z", riot_id: "A#1", social_links: { youtube: { value: "y", public: true }, twitch: { value: "t" } }, notes: "n", public_profile: true, public_name: "x" }],
      ["users", { id: "u-1", player_id: "p-1", avatar_version: 2, is_active: true, setup_completed_at: "2026-03-01T00:00:00.000Z", username: "a", display_name: "A", role: "owner", is_admin: true, password_hash: "h" }],
      ["riot_accounts", { id: "acc-1", owner_type: "player", player_id: "p-1", platform: "EUW1", platform_source: "riot", puuid: fakeStandIn("raw"), game_name: "A", tag_line: "EUW", label: "main", sync_status: "ok", sort_order: 1, role: "MID", created_at: "2026-01-01T00:00:00.000Z", resolve_attempts: 2, last_sync_at: "2026-12-01T00:00:00.000Z", sync_cursor: 5, sync_error: "e", history_backfill: { season: 2026, startedAt: "s", completedAt: "c", queues: { "420": { offset: 3, done: true } } }, tier: "GOLD", division: "I", league_points: 50, ranked_wins: 1, ranked_losses: 2, rank_updated_at: "2026-12-01T00:00:00.000Z", rank_queue: "solo" }],
    ];
    const scopes: AudienceSets[] = [
      sets({ self: "p-1", admin: true, roster: ["p-1"], kept: ["p-1"], directory: ["p-1"], stats: ["p-1"], coPlayers: ["p-1"], linked: ["acc-1"], accounts: ["acc-1"], coAccounts: ["acc-1"] }),
      sets({ roster: ["p-1"], stats: ["p-1"], linked: ["acc-1"], accounts: ["acc-1"], coAccounts: ["acc-1"] }),
      sets({ roster: ["p-1"], stats: ["p-1"], linked: ["acc-1"], accounts: ["acc-1"] }),
      sets({ roster: ["p-1"], linked: ["acc-1"] }),
      sets({ kept: ["p-1"] }),
      sets({ coPlayers: ["p-1"], coAccounts: ["acc-1"] }),
      sets({ coAccounts: ["acc-1"] }),
      NONE,
    ];
    const ID_SETS = ["roster", "kept", "directory", "stats", "coPlayers", "linked", "accounts", "coAccounts"] as const;
    /** Every set of `narrow` within the same set of `wide`: what the device may narrow a held row to without a new read. */
    const within = (narrow: AudienceSets, wide: AudienceSets) => (!narrow.admin || wide.admin) && (narrow.self === null || narrow.self === wide.self) && ID_SETS.every((k) => narrow[k].every((id) => wide[k].includes(id)));
    let pairs = 0;
    for (const [table, row] of rows) {
      for (const wide of scopes) {
        const held = redactRow(rule(table), row, { sets: wide })!;
        expect(redactRow(rule(table), held, { sets: wide }), `${table}, twice`).toEqual(held);
        for (const narrow of scopes.filter((s) => s !== wide && within(s, wide))) {
          pairs++;
          expect(redactRow(rule(table), held, { sets: narrow }), `${table}: ${JSON.stringify(wide)} then ${JSON.stringify(narrow)}`).toEqual(redactRow(rule(table), row, { sets: narrow }));
        }
      }
    }
    expect(pairs).toBeGreaterThan(30);
  });
});

describe("stand-ins", () => {
  const raw = "raw-puuid-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-raw";
  const other = "raw-puuid-zyxwvutsrqponmlkjihgfedcba9876543210ZYXWVUTSRQPONMLKJIHGFEDCBA-raw";

  it("on the server, turns each PUUID into its stand-in, in a column, in the participants and in the frames' keys, keeping \"\" and NULL", () => {
    const accounts = redactRow(rule("riot_accounts"), { id: "a", puuid: raw }, { sets: NONE, standIn: fakeStandIn })!;
    expect(accounts.puuid).toBe(fakeStandIn(raw));
    expect(redactRow(rule("riot_accounts"), { id: "a", puuid: null }, { sets: NONE, standIn: fakeStandIn })!.puuid).toBeNull();
    const details = redactRow(rule("match_details"), { match_id: "EUW1_1", participants: [{ puuid: raw, name: "A#1" }, { puuid: "", name: null }, { puuid: other }] }, { sets: NONE, standIn: fakeStandIn })!;
    expect(details.participants).toEqual([{ puuid: fakeStandIn(raw), name: "A#1" }, { puuid: "", name: null }, { puuid: fakeStandIn(other) }]);
    const timeline = redactRow(rule("match_timelines"), { match_id: "EUW1_1", participants: [{ puuid: raw, skills: [1] }], frames: { t: [0], p: { [raw]: { g: [1] }, [other]: { g: [2] } } } }, { sets: NONE, standIn: fakeStandIn })!;
    expect(timeline.frames).toEqual({ t: [0], p: { [fakeStandIn(raw)]: { g: [1] }, [fakeStandIn(other)]: { g: [2] } } });
    expect(JSON.stringify([accounts, details, timeline])).not.toContain("raw-puuid");
    const ranks = redactRow(rule("last_known_ranks"), { puuid: raw, tier: "GOLD" }, { sets: NONE, standIn: fakeStandIn })!;
    expect(ranks.puuid).toBe(fakeStandIn(raw));
  });

  it("on the server, refuses a game whose PUUIDs are not in the shape stand-ins are made in", () => {
    expect(redactRow(rule("match_details"), { match_id: "m", participants: { puuid: raw } }, { sets: NONE, standIn: fakeStandIn })).toBeNull();
    expect(redactRow(rule("match_timelines"), { match_id: "m", participants: [], frames: { t: [], p: [raw] } }, { sets: NONE, standIn: fakeStandIn })).toBeNull();
  });

  it("on the device, keeps stand-ins, \"\" and NULL, and refuses anything else: a column becomes NULL, a key or a game refuses the row", () => {
    const refused: string[] = [];
    const device = { sets: NONE, refused: (table: string, column: string) => refused.push(`${table}.${column}`) };
    const made = fakeStandIn(raw);
    expect(STAND_IN_FORM.test(made)).toBe(true);
    expect(redactRow(rule("riot_accounts"), { id: "a", puuid: made }, device)!.puuid).toBe(made);
    expect(redactRow(rule("riot_accounts"), { id: "a", puuid: raw }, device)!.puuid).toBeNull();
    expect(redactRow(rule("last_known_ranks"), { puuid: "", tier: "GOLD" }, device)).toEqual({ puuid: "", tier: "GOLD" });
    expect(redactRow(rule("last_known_ranks"), { puuid: raw, tier: "GOLD" }, device)).toBeNull();
    expect(redactRow(rule("match_details"), { match_id: "m", participants: [{ puuid: made }, { puuid: "" }, { puuid: null }, { name: "x" }] }, device)).not.toBeNull();
    expect(redactRow(rule("match_details"), { match_id: "m", participants: [{ puuid: made }, { puuid: raw }] }, device)).toBeNull();
    expect(redactRow(rule("match_timelines"), { match_id: "m", participants: [], frames: { t: [], p: { [raw]: {} } } }, device)).toBeNull();
    expect(redactRow(rule("match_timelines"), { match_id: "m", participants: [], frames: null }, device)).not.toBeNull();
    expect(refused).toEqual(["riot_accounts.puuid", "last_known_ranks.puuid", "match_details.participants", "match_timelines.frames"]);
    expect([made, "", null].every(isStandInValue)).toBe(true);
    expect([raw, "~1.short", `${made}x`, 7].some(isStandInValue)).toBe(false);
  });
});

describe("the viewer sets", () => {
  it("hold the viewer by the rights the catalogue's gates name, and every set for an administrator", () => {
    const viewer = (rights: AudienceSets["rights"], admin = false) => sets({ rights, admin });
    expect(holds(viewer([]), "S")).toBe(true);
    expect(["LU", "T", "M", "statsHolder"].filter((s) => holds(viewer([]), s as "LU"))).toEqual([]);
    expect(holds(viewer(["view-players"]), "LU")).toBe(true);
    expect(holds(viewer(["view-players"]), "T")).toBe(false);
    expect(holds(viewer(["view-team"]), "T")).toBe(true);
    expect(holds(viewer(["view-matches"]), "M")).toBe(false);
    expect(holds(viewer(["view-matches", "view-teammate-stats"]), "M")).toBe(true);
    expect(holds(viewer(["view-teammate-stats"]), "statsHolder")).toBe(true);
    expect(["S", "LU", "T", "M", "statsHolder"].every((s) => holds(viewer([], true), s as "LU"))).toBe(true);
  });

  it("are the catalogue's: every set a rule names is one audience.ts reads", () => {
    for (const table of [...Object.values(replicatedTable("players")!.columns), ...Object.values(replicatedTable("riot_accounts")!.columns)]) {
      if (table.kind === "to") for (const set of table.sets) expect(["self", "R", "K", "D", "St", "C", "L", "SA", "CA"]).toContain(set);
    }
  });
});
