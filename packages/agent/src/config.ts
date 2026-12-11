import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const envFile = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

export type McpTransport = "stdio" | "http" | "hosted";

export const config = {
  model: process.env.OPENAI_MODEL || "gpt-6.2-sol",
  newsMode: process.env.NEWS_MODE === "live" ? ("live" as const) : ("fixtures" as const),
  mcpTransport: (["stdio", "http", "hosted"].includes(process.env.MCP_TRANSPORT ?? "") ? process.env.MCP_TRANSPORT : "stdio") as McpTransport,
  mcpUrl: process.env.MCP_URL || "http://localhost:8787/mcp",
  /** Bearer token for an MCP server that requires one, e.g. the Cloudflare Worker. */
  mcpToken: process.env.MCP_TOKEN || undefined,
  port: Number(process.env.PORT ?? 8788),
};
