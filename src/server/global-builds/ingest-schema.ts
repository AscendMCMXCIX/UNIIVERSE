import { z } from "zod";
import { ALL_RANKS, ALL_ROLE, AUGMENT_NAME, AUGMENT_RARITIES, COLLECTED_CATEGORIES, FRAME_TIERS, GLOBAL_KINDS, GLOBAL_PLATFORMS, isFrameStratum, LADDER_DIVISIONS, LADDER_STRATA, MAX_VALUE_LENGTH, MAX_VALUES_PER_KIND, PATCH_FORMAT, RANK_GROUPS, RIFT_POSITIONS, rowProblem, totalsProblem } from "@/domain/global-builds";

/*
  What the global builds' ingestion route accepts (docs/GLOBAL_BUILDS.md, "The data path"): strict
  schemas, so a request can only ever carry counts of the kinds' formats, servers, the frame's tiers
  (Iron to Challenger, FRAME_TIERS: anything that is not a ladder tier is refused) and augment names. Every
  object is strict (a field it does not have, a player's or a match's identifier among them, is
  refused, not ignored); every number is finite and non-negative, every count a whole
  number, every list bounded; the rows' and totals' deep rules are the contract's (domain/global-builds
  rowProblem, totalsProblem). A refusal names the field or the rule, never the value sent.
*/

/** A window's counts are untrimmed deltas: each kind may hold this many values (the route trims to MAX_VALUES_PER_KIND when it merges). */
export const MAX_DELTA_VALUES = MAX_VALUES_PER_KIND * 5;
/** Rows in one window's request (one platform's day: every champion in every role of every category, Summoner's Rift's in each of its four rank groups, about 3,800 a patch at most, with room for a window across a patch day). */
export const MAX_WINDOW_ROWS = 8_000;
/** The stored groups a row or a total may name: Summoner's Rift's rank groups, and ALL_RANKS (ARAM, Arena). */
const GROUPS = [...RANK_GROUPS, ALL_RANKS] as const;
/** The request body's largest size, under Vercel's 4.5 MB limit. */
export const MAX_BODY_BYTES = 4_000_000;

const patch = z.string().regex(PATCH_FORMAT);
const instant = z
  .string()
  .max(40)
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/)
  .refine((v) => !Number.isNaN(Date.parse(v)), "not a time");
const whole = (max: number) => z.number().int().min(0).max(max);
const weight = z.number().finite().min(0).max(1e15);
const entry = z.tuple([z.string().max(MAX_VALUE_LENGTH), z.number().int().min(1).max(1e9), weight, weight, weight]);

export const rowSchema = z
  .object({
    patch,
    category: z.enum(COLLECTED_CATEGORIES),
    champion: z.number().int().min(1).max(99_999),
    role: z.enum([...RIFT_POSITIONS, ALL_ROLE]),
    group: z.enum(GROUPS),
    n: z.number().int().min(1).max(1e9),
    w: weight,
    w2: weight,
    ww: weight,
    tl: whole(1e9),
    kinds: z.record(z.string().max(10), z.array(entry).max(MAX_DELTA_VALUES + 1)),
  })
  .strict()
  .superRefine((row, ctx) => {
    const problem = rowProblem(row, MAX_DELTA_VALUES);
    if (problem) ctx.addIssue({ code: "custom", message: `row: ${problem}` });
  });

/** A window's games per patch, category and rank group (Summoner's Rift's "all": its distinct games, a game reached through two groups once): n matches, their Σ weight, the frame's tiers their drawn players came from (a rank group's own). */
export const totalsDeltaSchema = z
  .object({
    patch,
    category: z.enum(COLLECTED_CATEGORIES),
    group: z.enum(GROUPS),
    n: whole(1e9),
    w: weight,
    tiers: z.array(z.enum(FRAME_TIERS)).max(FRAME_TIERS.length),
  })
  .strict()
  .superRefine((t, ctx) => {
    const problem = totalsProblem({ ...t, platforms: [], firstWindow: null, lastWindow: null });
    if (problem) ctx.addIssue({ code: "custom", message: `totals: ${problem}` });
  });

const platform = z.enum(GLOBAL_PLATFORMS as [string, ...string[]]);

/** One platform's window: the cursor the collector read (null: none yet), the window it counted, and the window's counts. */
export const windowSchema = z
  .object({
    kind: z.literal("window"),
    platform,
    cursor: instant.nullable(),
    start: instant,
    end: instant,
    rows: z.array(rowSchema).max(MAX_WINDOW_ROWS),
    // Each category's games on each patch the window holds (Summoner's Rift's four rank groups and its distinct games, "all", ARAM and Arena: seven, on at most the three kept patches and a newer one).
    totals: z.array(totalsDeltaSchema).max(28),
  })
  .strict();

/** A patch's ladder sizes, stratum by stratum of the frame (players and pages, counted once a patch): at most every platform's LADDER_STRATA (15 × 31), each a ladder tier with one of its own divisions (Master II refused). */
export const populationSchema = z
  .object({
    kind: z.literal("population"),
    patch,
    strata: z
      .array(
        z
          .object({ platform, tier: z.enum(FRAME_TIERS), division: z.enum(LADDER_DIVISIONS), players: whole(10_000_000), pages: whole(100_000) })
          .strict()
          .refine((s) => isFrameStratum(s), { message: "not a stratum of the frame", path: ["division"] })
          .refine((s) => (s.players === 0) === (s.pages === 0) && s.players <= s.pages * 1_000 && s.players >= s.pages - 1, "players and pages that cannot be"),
      )
      .min(1)
      .max(GLOBAL_PLATFORMS.length * LADDER_STRATA.length),
  })
  .strict();

/** Arena's augment names for a patch (CommunityDragon's, read once a patch): ids, plain names, rarities. */
export const namesSchema = z
  .object({
    kind: z.literal("names"),
    patch,
    names: z
      .array(z.object({ id: z.number().int().min(1).max(99_999), name: z.string().regex(AUGMENT_NAME), rarity: z.enum(AUGMENT_RARITIES).nullable() }).strict())
      .min(1)
      .max(2_000),
  })
  .strict();

export const ingestSchema = z.discriminatedUnion("kind", [windowSchema, populationSchema, namesSchema]);
export type IngestBody = z.infer<typeof ingestSchema>;
export type WindowBody = z.infer<typeof windowSchema>;
export type PopulationBody = z.infer<typeof populationSchema>;
export type NamesBody = z.infer<typeof namesSchema>;

/** The schemas' own field names and the kinds': the only words of a path an answer repeats. */
const KNOWN_NAMES = new Set(["kind", "platform", "cursor", "start", "end", "rows", "totals", "patch", "category", "champion", "role", "group", "n", "w", "w2", "ww", "tl", "kinds", "tiers", "strata", "tier", "division", "players", "pages", "names", "id", "name", "rarity", ...GLOBAL_KINDS]);

/** The first problem with a body, as the field's path and the rule (zod's words), never the value sent: a key the schemas do not name (a record's) is shown as "?". */
export function bodyProblem(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "invalid";
  const where = issue.path.map((p) => (typeof p === "number" ? `[${p}]` : KNOWN_NAMES.has(String(p)) ? String(p) : "?")).join(".") || "body";
  // A custom rule's message is the contract's own words (rowProblem); zod's messages for the
  // built-in rules describe the rule, and an unrecognised key's name is all it repeats of the input.
  const rule = issue.code === "custom" ? issue.message : issue.code === "unrecognized_keys" ? "a field it does not have" : issue.code;
  return `${where}: ${rule}`.slice(0, 160);
}
