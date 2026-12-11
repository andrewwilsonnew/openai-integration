import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { providerFromEnv } from "./providers/index.ts";
import { createNewsServer } from "./server.ts";

// stdout carries the protocol, so anything human-readable goes to stderr.
const provider = providerFromEnv();
await createNewsServer(provider).connect(new StdioServerTransport());
console.error(`market-news MCP server on stdio (${provider.mode} data)`);
