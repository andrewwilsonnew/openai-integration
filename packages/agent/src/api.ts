import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { generateBriefing } from "./briefing.ts";
import { BriefingRequest } from "./types.ts";

export interface ApiDeps {
  generate: typeof generateBriefing;
  /** What GET /api/config reports, so the UI can show which model and data it is talking to. */
  info: () => { model: string; newsMode: string; mcpTransport: string; hasApiKey: boolean };
  log?: (err: unknown) => void;
}

/** The briefing API: JSON and server-sent-event routes over one generate function. */
export function createApi({ generate, info, log = console.error }: ApiDeps) {
  const app = new Hono();
  const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
  const parse = async (req: Request) => BriefingRequest.safeParse(await req.json().catch(() => null));

  app.get("/api/config", (c) => c.json(info()));

  app.post("/api/briefing", async (c) => {
    const parsed = await parse(c.req.raw);
    if (!parsed.success) return c.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, 400);
    try {
      return c.json(await generate(parsed.data.tickers));
    } catch (err) {
      log(err);
      return c.json({ error: message(err) }, 500);
    }
  });

  /**
   * The same briefing as POST /api/briefing, as server-sent events: a "progress" event for each tool call
   * while the agent works, then one "briefing" event with the result, or an "error" event.
   */
  app.post("/api/briefing/stream", async (c) => {
    const parsed = await parse(c.req.raw);
    if (!parsed.success) return c.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, 400);
    const { tickers } = parsed.data;
    return streamSSE(c, async (stream) => {
      try {
        const briefing = await generate(tickers, {
          onProgress: (event) => void stream.writeSSE({ event: "progress", data: JSON.stringify(event) }),
        });
        await stream.writeSSE({ event: "briefing", data: JSON.stringify(briefing) });
      } catch (err) {
        log(err);
        await stream.writeSSE({ event: "error", data: JSON.stringify({ error: message(err) }) });
      }
    });
  });

  return app;
}
