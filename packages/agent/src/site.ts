import { BriefingRequest } from "./types.ts";

/** Anything that answers requests: a Hono app, or a Cloudflare binding such as static assets. */
interface Handler {
  fetch(request: Request): Response | Promise<Response>;
}

export interface SiteDeps {
  /** The briefing API (createApi). */
  api: Handler;
  /** The built React app. */
  assets: Handler;
  /** Per-address rate limit: true if this address may start another briefing now. */
  allow: (address: string) => Promise<boolean>;
  /** Spend one of today's briefings: false once the daily cap is used up. */
  takeFromBudget: () => Promise<boolean>;
}

const tooMany = (error: string) => Response.json({ error }, { status: 429, headers: { "Retry-After": "60" } });

/**
 * The public demo: the React app, and the API behind two limits that cap what strangers can spend.
 * Only starting a briefing calls OpenAI, so only a valid briefing request is limited. The rate limit runs first, so one
 * address hammering the site can't use up the day's budget for everyone.
 */
export function createSite({ api, assets, allow, takeFromBudget }: SiteDeps) {
  return async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return assets.fetch(request);
    // Malformed requests go straight to the API for its 400, so they don't use up anyone's allowance.
    if (request.method === "POST" && pathname.startsWith("/api/briefing") && (await startsABriefing(request))) {
      const address = request.headers.get("cf-connecting-ip") ?? "unknown";
      if (!(await allow(address))) return tooMany("Too many briefings from your address. Try again in a minute.");
      if (!(await takeFromBudget())) {
        return tooMany(
          "Today's demo briefings are used up. The limit resets at midnight UTC, or clone the repo and run it with your own key.",
        );
      }
    }
    return api.fetch(request);
  };
}

async function startsABriefing(request: Request) {
  return BriefingRequest.safeParse(
    await request
      .clone()
      .json()
      .catch(() => null),
  ).success;
}

/**
 * At most `limit` hits per key in any `windowMs`, counted exactly. Refused attempts don't count, so a client that
 * keeps retrying is let back in once its earlier briefings are older than the window. Keys with no recent hits are
 * dropped once there are many of them, so memory stays bounded.
 */
export class SlidingWindow {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly windowMs: number) {}

  allow(key: string, limit: number, now = Date.now()): boolean {
    const since = now - this.windowMs;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > since);
    const allowed = recent.length < limit;
    if (allowed) recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 10_000) this.forgetBefore(since);
    return allowed;
  }

  get size() {
    return this.hits.size;
  }

  private forgetBefore(since: number) {
    for (const [key, times] of this.hits) if (times.every((t) => t <= since)) this.hits.delete(key);
  }
}

/** A counter per UTC day: the logic of the daily cap, independent of where the count is stored. */
export async function takeOne(
  store: { get(key: string): Promise<number | undefined>; put(key: string, value: number): Promise<void> },
  limit: number,
  now = new Date(),
) {
  const day = now.toISOString().slice(0, 10);
  const used = (await store.get(day)) ?? 0;
  if (used >= limit) return false;
  await store.put(day, used + 1);
  return true;
}
