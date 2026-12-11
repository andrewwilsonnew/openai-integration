import { createMcpHandler } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import type { NewsProvider } from "./providers/types.ts";
import { createNewsServer } from "./server.ts";

export interface AppOptions {
  /** When set, /mcp requires `Authorization: Bearer <token>`. */
  token?: string;
  /** Refuse /mcp entirely when no token is configured, so a deployment can't be left open by mistake. */
  requireToken?: boolean;
}

/** The HTTP face of the MCP server, shared by the Node server (http.ts) and the Cloudflare Worker (worker.ts). */
export function createApp(provider: NewsProvider, { token, requireToken = false }: AppOptions = {}) {
  const mcp = createMcpHandler(() => createNewsServer(provider));
  const app = new Hono();
  app.get("/", (c) =>
    c.json({
      name: "market-news-mcp",
      description: "MCP server for a portfolio news briefing agent: get_quote, search_news and get_article.",
      repo: "https://github.com/andrewwilsonnew/openai-integration",
      mode: provider.mode,
      routes: { "/mcp": "MCP over Streamable HTTP (bearer token required when configured)", "/health": "health check" },
    }),
  );
  app.get("/health", (c) => c.json({ ok: true, mode: provider.mode }));
  app.all("/mcp", async (c) => {
    if (!token) {
      if (requireToken) return c.json({ error: "MCP_TOKEN is not configured on the server" }, 503);
    } else if (!bearerMatches(c.req.header("authorization"), token)) {
      return c.json({ error: "Missing or invalid bearer token" }, 401, { "WWW-Authenticate": "Bearer" });
    }
    return mcp.fetch(c.req.raw);
  });
  return app;
}

/** Constant-time comparison, so response timing doesn't reveal how much of a guessed token was right. */
export function bearerMatches(header: string | undefined, token: string): boolean {
  const presented = new TextEncoder().encode(header?.startsWith("Bearer ") ? header.slice(7) : "");
  const expected = new TextEncoder().encode(token);
  let diff = presented.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) diff |= (presented[i] ?? 0) ^ (expected[i] ?? 0);
  return diff === 0;
}
