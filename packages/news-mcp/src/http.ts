import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { providerFromEnv } from "./providers/index.ts";

const provider = providerFromEnv();
const port = Number(process.env.MCP_PORT ?? 8787);
const token = process.env.MCP_TOKEN || undefined;
const app = createApp(provider, { token });

serve({ fetch: app.fetch, port }, () =>
  console.error(`market-news MCP server on http://localhost:${port}/mcp (${provider.mode} data${token ? ", bearer token required" : ""})`),
);
