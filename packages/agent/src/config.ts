import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

try {
  const envFile = fileURLToPath(new URL("../../../.env", import.meta.url));
  if (existsSync(envFile)) process.loadEnvFile(envFile);
} catch {
  // No filesystem to read .env from (Cloudflare Workers): settings come from the Worker's vars and secrets.
}

export type McpTransport = "stdio" | "http" | "hosted";

export const config = {
  model: process.env.OPENAI_MODEL || "gpt-6.2-sol",
  newsMode: process.env.NEWS_MODE === "live" ? ("live" as const) : ("fixtures" as const),
  mcpTransport: (["stdio", "http", "hosted"].includes(process.env.MCP_TRANSPORT ?? "")
    ? process.env.MCP_TRANSPORT
    : "stdio") as McpTransport,
  mcpUrl: process.env.MCP_URL || "http://localhost:8787/mcp",
  /** Bearer token for an MCP server that requires one, e.g. the Cloudflare Worker. */
  mcpToken: process.env.MCP_TOKEN || undefined,
  port: Number(process.env.PORT ?? 8788),
  /** How to reach an HTTP MCP server, e.g. a Cloudflare service binding's fetch. Defaults to the global fetch. */
  mcpFetch: undefined as typeof fetch | undefined,
  /**
   * Open and close an MCP connection for each briefing instead of sharing one. Cloudflare Workers need this:
   * a connection opened while handling one request can't be used by another.
   */
  mcpPerRun: false,
};
