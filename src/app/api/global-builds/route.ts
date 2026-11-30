import { NextResponse, type NextRequest } from "next/server";
import { getAppDb } from "@/server/bootstrap";
import { jobRequestAuthorised } from "@/server/jobs/authorise";
import { redactedJson } from "@/server/jobs/answer-redact";
import { log } from "@/server/observability/log";
import { collectorState, ingestNames, ingestPopulation, ingestWindow, type IngestAnswer } from "@/server/global-builds/ingest";
import { bodyProblem, ingestSchema, MAX_BODY_BYTES } from "@/server/global-builds/ingest-schema";
import { forgetGlobalBuilds } from "@/server/global-builds/load";
import { ingestionGate } from "@/server/global-builds/switch";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The global builds' ingestion (docs/GLOBAL_BUILDS.md, "The data path"), for the collector on
 * GitHub's runner (scripts/global-builds/run.ts) and nothing else:
 *   GET  /api/global-builds   the collector's state: the gate, the current patch, the cursors, the
 *                             current patch's ladder sizes, the stored names, the storage used and
 *                             the cap, and (only while the collection is open) the team's accounts
 *                             as keyed digests
 *   POST /api/global-builds   one of: a platform window's counts ("window"), a patch's ladder sizes
 *                             ("population"), Arena's augment names ("names")
 * Authenticated with `Authorization: Bearer $CRON_SECRET` only (constant time, jobRequestAuthorised).
 * A write is refused while the code switch is off (before its body is read), and checked against
 * strict schemas (ingest-schema.ts) before anything is written (ingest.ts: exactly once, retention,
 * the storage cap). Answers are counts and words: nothing sent is repeated, and they go through the
 * public logs' redaction all the same.
 */
function refused(request: NextRequest): NextResponse | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured on the server." }, { status: 503 });
  if (!jobRequestAuthorised(request.headers.get("authorization"), secret)) return NextResponse.json({ ok: false, error: "Unauthorised" }, { status: 401 });
  return null;
}

export async function GET(request: NextRequest) {
  const denied = refused(request);
  if (denied) return denied;
  const db = await getAppDb();
  return redactedJson(await collectorState(db, process.env.CRON_SECRET!), 200);
}

/** The body as text, at most MAX_BODY_BYTES (a larger one is refused unread). */
async function bodyText(request: NextRequest): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return null;
  const text = await request.text();
  return Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES ? null : text;
}

const answer = (a: IngestAnswer) => redactedJson({ ok: a.ok, outcome: a.outcome, ...(a.rows !== undefined ? { rows: a.rows } : {}), ...(a.dropped !== undefined ? { dropped: a.dropped } : {}), ...(a.error ? { error: a.error } : {}), ...(a.off ? { off: a.off } : {}) }, a.status);

export async function POST(request: NextRequest) {
  const denied = refused(request);
  if (denied) return denied;
  const gate = ingestionGate();
  if (!gate.open) return answer({ ok: false, outcome: "off", status: 403, error: "the global builds' collection is off", off: gate.off });
  const text = await bodyText(request);
  if (text === null) return answer({ ok: false, outcome: "refused", status: 413, error: "a body larger than the limit" });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return answer({ ok: false, outcome: "refused", status: 400, error: "a body that is not JSON" });
  }
  const parsed = ingestSchema.safeParse(json);
  if (!parsed.success) return answer({ ok: false, outcome: "refused", status: 400, error: bodyProblem(parsed.error) });
  const db = await getAppDb();
  try {
    const body = parsed.data;
    const result = body.kind === "window" ? await ingestWindow(db, body) : body.kind === "population" ? await ingestPopulation(db, body) : await ingestNames(db, body);
    // The page's cached reads hold the counts before this write.
    if (result.ok && result.outcome === "counted" && body.kind !== "population") forgetGlobalBuilds();
    return answer(result);
  } catch (error) {
    log("error", "global-builds.ingest_failed", { error });
    return answer({ ok: false, outcome: "refused", status: 500, error: "the write failed (details in the server log)" });
  }
}
