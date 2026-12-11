import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { closeMcp, generateBriefing } from "./briefing.ts";
import { config } from "./config.ts";
import { BriefingRequest } from "./types.ts";

const app = new Hono();

app.get("/api/config", (c) =>
  c.json({ model: config.model, newsMode: config.newsMode, mcpTransport: config.mcpTransport, hasApiKey: Boolean(process.env.OPENAI_API_KEY) }),
);

app.post("/api/briefing", async (c) => {
  const parsed = BriefingRequest.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, 400);
  try {
    return c.json(await generateBriefing(parsed.data.tickers));
  } catch (err) {
    console.error(err);
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

/**
 * The same briefing as POST /api/briefing, as server-sent events: a "progress" event for each tool call
 * while the agent works, then one "briefing" event with the result, or an "error" event.
 */
app.post("/api/briefing/stream", async (c) => {
  const parsed = BriefingRequest.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues.map((i) => i.message).join("; ") }, 400);
  const { tickers } = parsed.data;
  return streamSSE(c, async (stream) => {
    try {
      const briefing = await generateBriefing(tickers, {
        onProgress: (event) => void stream.writeSSE({ event: "progress", data: JSON.stringify(event) }),
      });
      await stream.writeSSE({ event: "briefing", data: JSON.stringify(briefing) });
    } catch (err) {
      console.error(err);
      await stream.writeSSE({ event: "error", data: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) });
    }
  });
});

const server = serve({ fetch: app.fetch, port: config.port }, () =>
  console.log(`API on http://localhost:${config.port} (model ${config.model}, ${config.newsMode} news, MCP over ${config.mcpTransport})`),
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await closeMcp();
    server.close();
    process.exit(0);
  });
}
