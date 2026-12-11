import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { providerFromEnv } from "./providers/index.ts";

const provider = providerFromEnv();
const port = Number(process.env.MCP_PORT ?? 8787);
const token = process.env.MCP_TOKEN || undefined;
const app = createApp(provider, { token });

const server = serve({ fetch: app.fetch, port }, () =>
  console.error(`market-news MCP server on http://localhost:${port}/mcp (${provider.mode} data${token ? ", bearer token required" : ""})`),
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
