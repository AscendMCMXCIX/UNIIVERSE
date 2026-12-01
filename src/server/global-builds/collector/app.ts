import { z } from "zod";
import { EXCLUDE_TOKEN } from "../exclude";
import type { CollectorState } from "../ingest";
import type { CollectorApp } from "./run";

/*
  The collector's calls to the app (docs/GLOBAL_BUILDS.md, "The data path"): GET and POST
  /api/global-builds under `Authorization: Bearer $CRON_SECRET`, over HTTPS only (a local address is
  allowed for a developer's own run), so the secret goes nowhere else. A POST is tried once more
  after a network error or a 5xx (the route counts a window exactly once, so a second try that
  arrives after the first answers "already counted"). The state is checked before it is used.
*/

const instant = z.string().max(40).refine((v) => !Number.isNaN(Date.parse(v)));
const stateSchema = z.object({
  ok: z.literal(true),
  collection: z.object({ open: z.boolean(), off: z.array(z.string().max(40)).max(10) }),
  currentPatch: z.string().regex(/^\d{1,2}\.\d{1,2}$/).nullable(),
  previousPatch: z.string().regex(/^\d{1,2}\.\d{1,2}$/).nullable(),
  // Optional: an app on an older commit sends none (the collector then keeps the previous patch on).
  oldestPatch: z.string().regex(/^\d{1,2}\.\d{1,2}$/).nullable().optional(),
  cursors: z.record(z.string().max(8), instant),
  population: z.array(z.object({ platform: z.string().max(8), tier: z.string().max(12), division: z.string().max(3), players: z.number().int().min(0), pages: z.number().int().min(0), readAt: instant })).max(1_000),
  names: z.number().int().min(0),
  storage: z.object({ bytes: z.number().min(0), maxBytes: z.number().min(0), diskBytes: z.number().min(0) }),
  exclude: z.array(z.string().regex(EXCLUDE_TOKEN)).max(10_000),
  keyToken: z.string().regex(EXCLUDE_TOKEN).nullable(),
});

/** The app's address, if it is one the secret may be sent to: HTTPS, or a local address. */
export function appBase(url: string | undefined): string | null {
  try {
    const u = new URL(url ?? "");
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(local && u.protocol === "http:")) return null;
    return `${u.origin}${u.pathname.replace(/\/$/, "")}`;
  } catch {
    return null;
  }
}

export class AppError extends Error {
  constructor(public readonly status: number) {
    super(`the app answered ${status}`);
    this.name = "AppError";
  }
}

export function appClient(env: NodeJS.ProcessEnv, options: { fetchImpl?: typeof fetch; retryMs?: number; timeoutMs?: number } = {}): CollectorApp {
  const base = appBase(env.APP_URL);
  const secret = env.CRON_SECRET ?? "";
  const fetchImpl = options.fetchImpl ?? fetch;
  const call = async (method: "GET" | "POST", body?: string): Promise<Response> => {
    if (!base) throw new AppError(0);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
    try {
      return await fetchImpl(`${base}/api/global-builds`, { method, headers: { authorization: `Bearer ${secret}`, ...(body ? { "content-type": "application/json" } : {}) }, body, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    async state(): Promise<CollectorState> {
      const res = await call("GET");
      if (!res.ok) throw new AppError(res.status);
      const parsed = stateSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) throw new AppError(res.status);
      return parsed.data as CollectorState;
    },
    async post(body: unknown) {
      const text = typeof body === "string" ? body : JSON.stringify(body);
      for (let attempt = 0; ; attempt += 1) {
        try {
          const res = await call("POST", text);
          if (res.status >= 500 && attempt === 0) throw new AppError(res.status);
          const json = (await res.json().catch(() => null)) as { outcome?: unknown } | null;
          return { status: res.status, outcome: typeof json?.outcome === "string" && json.outcome.length <= 40 ? json.outcome : null };
        } catch (err) {
          if (attempt > 0 || !base) throw err;
          await new Promise((r) => setTimeout(r, options.retryMs ?? 5_000));
        }
      }
    },
  };
}
