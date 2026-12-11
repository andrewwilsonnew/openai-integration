/**
 * The public demo on Cloudflare Workers: the React app and the briefing API in one Worker (see demo.ts).
 * Data is the fictional demo market only. Costs are capped by a per-address rate limit and a daily briefing limit.
 */
import { DurableObject } from "cloudflare:workers";
import { getGlobalTraceProvider } from "@openai/agents";
import { createDemo, type DemoEnv } from "./demo.ts";
import { takeOne } from "./site.ts";

/** Today's briefing count. One instance for the whole site, so the count is exact. */
export class DailyBudget extends DurableObject {
  take(limit: number): Promise<boolean> {
    return takeOne(this.ctx.storage, limit);
  }
}

let demo: ReturnType<typeof createDemo> | undefined;

export default {
  async fetch(request: Request, env: DemoEnv, ctx: ExecutionContext): Promise<Response> {
    demo ??= createDemo(env);
    const response = await demo(request);
    // Traces are exported in the background; give them time to send after the response.
    ctx.waitUntil(getGlobalTraceProvider().forceFlush());
    return response;
  },
};
