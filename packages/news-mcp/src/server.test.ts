import assert from "node:assert/strict";
import { test } from "node:test";
import { MCPServerStdio } from "@openai/agents";
import { serve } from "@hono/node-server";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { AddressInfo } from "node:net";
import { MCPServerStreamableHttp } from "@openai/agents";
import { FixtureProvider } from "./providers/fixtures.ts";
import type { NewsProvider } from "./providers/types.ts";
import { createNewsServer } from "./server.ts";

test("fixture search expands a ticker to the company name, keeping keyword noise", async () => {
  const ids = (await new FixtureProvider().searchNews("HLVN", 7)).map((a) => a.id);
  assert.deepEqual(ids.sort(), ["askw-002", "hlvn-001", "hlvn-002", "hlvn-003", "hlvn-004", "park-001"]);
});

test("fixture search respects the lookback window", async () => {
  const ids = (await new FixtureProvider().searchNews("MRDW", 1)).map((a) => a.id);
  assert.deepEqual(ids, ["mrdw-006"]);
});

test("keyword search also finds a different company with a similar name", async () => {
  const ids = (await new FixtureProvider().searchNews("CRVT", 7)).map((a) => a.id);
  assert.deepEqual(ids.sort(), ["crvt-001", "crvt-002"]);
});

test("unknown ticker has no quote and no news", async () => {
  const p = new FixtureProvider();
  assert.equal(await p.getQuote("ZZZZ"), null);
  assert.deepEqual(await p.searchNews("ZZZZ", 7), []);
});

test("the stdio server speaks MCP to the Agents SDK client", async () => {
  const server = new MCPServerStdio({
    name: "market-news",
    command: process.execPath,
    args: ["--import", "tsx", new URL("./stdio.ts", import.meta.url).pathname],
    env: { ...process.env, NEWS_MODE: "fixtures" } as Record<string, string>,
  });
  await server.connect();
  try {
    const names = (await server.listTools()).map((t) => t.name).sort();
    assert.deepEqual(names, ["get_article", "get_quote", "search_news"]);
    const result = await server.callToolResult("get_quote", { ticker: "QBRK" });
    assert.equal((result.structuredContent as { name: string }).name, "Quillbrook Foods");
    const missing = await server.callToolResult("get_article", { id: "nope" });
    assert.equal(missing.isError, true);
  } finally {
    await server.close();
  }
});

test("extra fields from a provider are stripped, so strict clients accept the results", async () => {
  // Regression: the Finnhub provider returned `body` in search results, and the
  // Agents SDK client (which validates against outputSchema after listTools) rejected every call.
  const fixtures = new FixtureProvider();
  const leaky: NewsProvider = {
    mode: "live",
    getQuote: async (t) => ({ ...(await fixtures.getQuote(t)), extra: 1 }) as never,
    searchNews: async (q, d) => (await fixtures.searchNews(q, d)).map((a) => ({ ...a, body: "full text" })),
    getArticle: async (id) => ({ ...(await fixtures.getArticle(id)), extra: 1 }) as never,
  };
  const mcp = createMcpHandler(() => createNewsServer(leaky));
  const http = serve({ fetch: (req) => mcp.fetch(req), port: 0 });
  await new Promise((r) => http.once("listening", r));
  const client = new MCPServerStreamableHttp({ name: "t", url: `http://localhost:${(http.address() as AddressInfo).port}/` });
  await client.connect();
  try {
    await client.listTools();
    for (const [tool, args] of [
      ["search_news", { query: "QBRK", days: 7 }],
      ["get_quote", { ticker: "QBRK" }],
      ["get_article", { id: "qbrk-001" }],
    ] as const) {
      const r = await client.callTool(tool, args);
      assert.ok(!JSON.stringify(r).includes('"body":"full text"') && !JSON.stringify(r).includes('"extra"'), tool);
    }
  } finally {
    await client.close();
    await mcp.close();
    http.close();
  }
});
