import assert from "node:assert/strict";
import { test } from "node:test";
import { config } from "./config.ts";
import { createDemo, type DemoEnv } from "./demo.ts";
import type { BriefingResponse } from "./types.ts";

function env(overrides: Partial<DemoEnv> = {}) {
  const used = { mcp: [] as string[], limitKeys: [] as string[], budgetLimit: 0 };
  const demoEnv: DemoEnv = {
    ASSETS: { fetch: async () => new Response("<html>") },
    MCP: {
      fetch: async (input) => {
        used.mcp.push(String(input instanceof Request ? input.url : input));
        return new Response("{}");
      },
    },
    BRIEFING_RATE_LIMIT: {
      limit: async ({ key }) => {
        used.limitKeys.push(key);
        return { success: true };
      },
    },
    BUDGET: {
      idFromName: (name) => name,
      get: () => ({
        take: async (limit: number) => {
          used.budgetLimit = limit;
          return true;
        },
      }),
    },
    MCP_URL: "https://mcp.test/mcp",
    MCP_TOKEN: "tok",
    OPENAI_MODEL: "demo-model",
    DAILY_BRIEFINGS: "7",
    ...overrides,
  };
  return { demoEnv, used };
}

const briefing = {
  holdings: [],
  trace: [],
  model: "demo-model",
  newsMode: "fixtures",
  mcpTransport: "hosted",
  elapsedMs: 0,
} as BriefingResponse;
const post = new Request("https://demo.test/api/briefing", {
  method: "POST",
  headers: { "content-type": "application/json", "cf-connecting-ip": "192.0.2.4" },
  body: JSON.stringify({ tickers: ["HLVN"] }),
});

test("the demo runs the agent on the hosted transport against the MCP Worker, one connection per briefing", async () => {
  const { demoEnv, used } = env();
  const demo = createDemo(demoEnv, async () => briefing);
  assert.deepEqual(await (await demo(new Request("https://demo.test/api/config"))).json(), {
    model: "demo-model",
    newsMode: "fixtures",
    mcpTransport: "hosted",
    hasApiKey: false,
  });
  assert.equal(config.mcpUrl, "https://mcp.test/mcp");
  assert.equal(config.mcpToken, "tok");
  assert.equal(config.mcpPerRun, true);
  await config.mcpFetch?.("https://mcp.test/mcp");
  assert.deepEqual(used.mcp, ["https://mcp.test/mcp"], "MCP requests go through the service binding");
  assert.equal(await (await demo(new Request("https://demo.test/"))).text(), "<html>");
});

test("starting a briefing passes the rate limit and the daily cap from DAILY_BRIEFINGS", async () => {
  const { demoEnv, used } = env({ OPENAI_API_KEY: "sk-test" });
  const res = await createDemo(demoEnv, async () => briefing)(post.clone());
  assert.equal(res.status, 200);
  assert.deepEqual(used.limitKeys, ["192.0.2.4"]);
  assert.equal(used.budgetLimit, 7);
  const info = await (await createDemo(demoEnv, async () => briefing)(new Request("https://demo.test/api/config"))).json();
  assert.equal((info as { hasApiKey: boolean }).hasApiKey, true);
});

test("without DAILY_BRIEFINGS or OPENAI_MODEL the defaults apply", async () => {
  const { demoEnv, used } = env({ DAILY_BRIEFINGS: undefined, OPENAI_MODEL: undefined });
  await createDemo(demoEnv, async () => briefing)(post.clone());
  assert.equal(used.budgetLimit, 50);
  assert.equal(config.model, "demo-model", "keeps the model already configured");
});
