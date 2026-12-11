import assert from "node:assert/strict";
import { test } from "node:test";
import { whatTheAgentSaw } from "./seen.ts";

const snippet = (id: string) => ({
  id,
  headline: `H ${id}`,
  source: "Ledger Wire",
  publishedAt: "2026-12-09T08:00:00Z",
  url: "u",
  snippet: `S ${id}`,
});

test("collects opened articles and search snippets, whether or not output is wrapped in MCP text content", () => {
  const wrapped = JSON.stringify([{ type: "text", text: JSON.stringify({ articles: [snippet("a"), snippet("b")] }) }]);
  const seen = whatTheAgentSaw([
    { name: "get_quote", arguments: '{"ticker":"X"}', output: '{"ticker":"X"}' },
    { name: "search_news", arguments: '{"query":"X"}', output: wrapped },
    { name: "search_news", arguments: '{"query":"Y"}', output: JSON.stringify({ articles: [snippet("c")] }) },
    { name: "get_article", arguments: '{"id":"a"}', output: null },
    { name: "get_article", arguments: '{"id":"a"}', output: null },
    { name: "get_article", arguments: "not json", output: null },
  ]);
  assert.deepEqual(seen.read, ["a"]);
  assert.deepEqual(
    seen.snippets.map((s) => s.id),
    ["a", "b", "c"],
  );
  assert.equal(seen.snippets[1]?.snippet, "S b");
});

test("failed or malformed searches contribute nothing", () => {
  const seen = whatTheAgentSaw([
    { name: "search_news", arguments: "{}", output: "An error occurred while running the tool." },
    { name: "search_news", arguments: "{}", output: null },
    { name: "search_news", arguments: "{}", output: JSON.stringify({ articles: [{ id: "x" }] }) },
  ]);
  assert.deepEqual(seen, { read: [], snippets: [] });
});
