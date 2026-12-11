import { setDefaultOpenAIKey } from "@openai/agents";
import { createApi } from "./api.ts";
import { generateBriefing } from "./briefing.ts";
import { config } from "./config.ts";
import { createSite } from "./site.ts";

/** The Worker's bindings and settings (wrangler.jsonc, plus the OPENAI_API_KEY and MCP_TOKEN secrets). */
export interface DemoEnv {
  ASSETS: Fetcher;
  /** Service binding to the market-news-mcp Worker. */
  MCP: Fetcher;
  BRIEFING_RATE_LIMIT: RateLimit;
  BUDGET: DurableObjectNamespace<{ take(limit: number): Promise<boolean> }>;
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
  MCP_URL: string;
  MCP_TOKEN?: string;
  DAILY_BRIEFINGS?: string;
}

/**
 * The public demo, configured from the Worker's environment: the agent on the hosted MCP transport, where OpenAI
 * calls the market-news-mcp Worker directly and citations are verified through the service binding to it.
 */
export function createDemo(env: DemoEnv, generate: typeof generateBriefing = generateBriefing) {
  if (env.OPENAI_API_KEY) setDefaultOpenAIKey(env.OPENAI_API_KEY);
  Object.assign(config, {
    model: env.OPENAI_MODEL || config.model,
    newsMode: "fixtures",
    mcpTransport: "hosted",
    mcpUrl: env.MCP_URL,
    mcpToken: env.MCP_TOKEN,
    mcpFetch: (input: Request | string | URL, init?: RequestInit) => env.MCP.fetch(input, init),
    mcpPerRun: true,
  });
  const limit = Number(env.DAILY_BRIEFINGS ?? 50);
  return createSite({
    api: createApi({
      generate,
      info: () => ({
        model: config.model,
        newsMode: config.newsMode,
        mcpTransport: config.mcpTransport,
        hasApiKey: Boolean(env.OPENAI_API_KEY),
      }),
    }),
    assets: env.ASSETS,
    allow: async (key) => (await env.BRIEFING_RATE_LIMIT.limit({ key })).success,
    takeFromBudget: () => env.BUDGET.get(env.BUDGET.idFromName("site")).take(limit),
  });
}
