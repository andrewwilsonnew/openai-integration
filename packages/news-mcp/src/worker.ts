/**
 * The MCP server as a Cloudflare Worker, so OpenAI's Responses API can call it directly (MCP_TRANSPORT=hosted).
 * It serves the fictional demo market only: the data is bundled, nothing here reads files or calls other services.
 * A bearer token is required; set it with `npx wrangler secret put MCP_TOKEN`.
 */
import market from "../fixtures/market.json" with { type: "json" };
import { createApp } from "./app.ts";
import { FixtureProvider, type Market } from "./providers/fixtures.ts";

interface Env {
  MCP_TOKEN?: string;
}

const provider = new FixtureProvider(market as Market);
let cached: { token: string | undefined; app: ReturnType<typeof createApp> } | undefined;

export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    let current = cached;
    if (!current || current.token !== env.MCP_TOKEN) {
      current = { token: env.MCP_TOKEN, app: createApp(provider, { token: env.MCP_TOKEN, requireToken: true }) };
      cached = current;
    }
    return current.app.fetch(request);
  },
};
