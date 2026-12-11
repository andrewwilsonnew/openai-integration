/**
 * The public demo on Cloudflare Workers: the React app and the briefing API in one Worker (see demo.ts).
 * Data is the fictional demo market only. Costs are capped by a per-address rate limit and a daily briefing limit,
 * both kept by the DemoLimits Durable Object.
 */
import { DurableObject } from "cloudflare:workers";
import { getGlobalTraceProvider } from "@openai/agents";
import { createDemo, type DemoEnv } from "./demo.ts";
import { SlidingWindow, takeOne } from "./site.ts";

/**
 * The demo's limits, in one instance for the whole site so every count is exact: briefings per address in the last
 * minute (in memory: an instance is only evicted after being idle for longer than the window) and briefings today
 * (in storage, so it survives restarts and deploys).
 */
export class DemoLimits extends DurableObject {
  private readonly perAddress = new SlidingWindow(60_000);

  allow(address: string, perMinute: number): boolean {
    return this.perAddress.allow(address, perMinute);
  }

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
