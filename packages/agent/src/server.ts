import { serve } from "@hono/node-server";
import { createApi } from "./api.ts";
import { closeMcp, generateBriefing } from "./briefing.ts";
import { config } from "./config.ts";

const app = createApi({
  generate: generateBriefing,
  info: () => ({
    model: config.model,
    newsMode: config.newsMode,
    mcpTransport: config.mcpTransport,
    hasApiKey: Boolean(process.env.OPENAI_API_KEY),
  }),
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
