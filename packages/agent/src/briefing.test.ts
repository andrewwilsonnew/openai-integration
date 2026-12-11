import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_EVIDENCE_CHARS, checkEvidence, describeToolCall, evidenceInText, rememberHeadlines, toolCallOf } from "./briefing.ts";

const body = "The company said the affected customers accounted for about 18% of revenue in the last fiscal year.";

test("evidence must be quoted from the article", () => {
  assert.ok(evidenceInText("accounted for about 18% of revenue", body));
  assert.ok(evidenceInText("“Accounted  for about 18% of revenue.”", body), "case, whitespace and curly quotes are ignored");
  assert.ok(!evidenceInText("accounted for roughly 18% of revenue", body), "paraphrase fails");
  assert.ok(!evidenceInText("18%", body), "fragments too short to be meaningful fail");
});

test("evidence must be short enough to pinpoint the claim", () => {
  const long = `${"word ".repeat(70)}end.`;
  assert.ok(long.length > MAX_EVIDENCE_CHARS);
  assert.match(checkEvidence(long, long) ?? "", /limit is 300/);
  assert.equal(checkEvidence("accounted for about 18% of revenue", body), null);
  assert.match(checkEvidence("accounted for roughly 18% of revenue", body) ?? "", /not a verbatim quote/);
});

test("progress labels describe each tool call, using headlines seen in search results", () => {
  const headlines = new Map<string, string>();
  rememberHeadlines(
    [{ type: "text", text: JSON.stringify({ articles: [{ id: "hlvn-001", headline: "Halvane loses export licence" }] }) }],
    headlines,
  );
  assert.equal(describeToolCall("get_quote", '{"ticker":"HLVN"}'), "Getting the price of HLVN");
  assert.equal(describeToolCall("search_news", '{"query":"HLVN","days":7}'), "Searching 7 days of news for HLVN");
  assert.equal(describeToolCall("get_article", '{"id":"hlvn-001"}', headlines), "Reading “Halvane loses export licence”");
  assert.equal(describeToolCall("get_article", '{"id":"zz-9"}', headlines), "Reading article zz-9");
  assert.equal(describeToolCall("get_article", "not json"), "Reading article");
  assert.equal(describeToolCall("something_else", "{}"), "Calling something_else");
});

test("headlines are collected from a plain JSON string too", () => {
  const headlines = new Map<string, string>();
  rememberHeadlines(JSON.stringify({ articles: [{ id: "a", headline: "Quote \"marks\" survive" }] }), headlines);
  assert.equal(headlines.get("a"), 'Quote "marks" survive');
});

test("hosted MCP calls are traced by the MCP tool's own name and arguments", () => {
  const output = JSON.stringify({ ticker: "HLVN" });
  const hosted = (providerData: Record<string, unknown>) =>
    ({ type: "hosted_tool_call", name: "mcp_call", output, providerData }) as Parameters<typeof toolCallOf>[0];
  assert.deepEqual(toolCallOf(hosted({ type: "mcp_call", name: "get_quote", arguments: '{"ticker":"HLVN"}' })), {
    name: "get_quote",
    arguments: '{"ticker":"HLVN"}',
    output,
  });
  assert.equal(toolCallOf(hosted({ type: "mcp_list_tools" })), undefined);
  const local = { type: "function_call", name: "search_news", arguments: "{}", callId: "c1" } as Parameters<typeof toolCallOf>[0];
  assert.deepEqual(toolCallOf(local), { name: "search_news", arguments: "{}" });
});
