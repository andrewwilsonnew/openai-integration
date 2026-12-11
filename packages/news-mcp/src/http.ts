import { serve } from "@hono/node-server";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { providerFromEnv } from "./providers/index.ts";
import { createNewsServer } from "./server.ts";

const provider = providerFromEnv();
const mcp = createMcpHandler(() => createNewsServer(provider));
const port = Number(process.env.MCP_PORT ?? 8787);

const app = new Hono();
app.get("/health", (c) => c.json({ ok: true, mode: provider.mode }));
app.all("/mcp", (c) => mcp.fetch(c.req.raw));

serve({ fetch: app.fetch, port }, () => console.error(`market-news MCP server on http://localhost:${port}/mcp (${provider.mode} data)`));
