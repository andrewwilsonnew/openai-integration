import assert from "node:assert/strict";
import { test } from "node:test";
import { MCPServerStdio } from "@openai/agents";
import { FixtureProvider } from "./providers/fixtures.ts";

test("fixture search expands a ticker to the company name, keeping keyword noise", async () => {
  const ids = (await new FixtureProvider().searchNews("HLVN", 7)).map((a) => a.id);
  assert.deepEqual(ids.sort(), ["hlvn-001", "hlvn-002", "hlvn-003", "park-001"]);
});

test("fixture search respects the lookback window", async () => {
  const ids = (await new FixtureProvider().searchNews("MRDW", 3)).map((a) => a.id);
  assert.deepEqual(ids, ["mrdw-001"]);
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
