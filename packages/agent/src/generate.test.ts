/**
 * generateBriefing end to end: a scripted model drives the real fixture MCP server over stdio,
 * so the agent loop, progress events, trace and citation checks all run without calling OpenAI.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { type Model, type ModelRequest, type ModelResponse, type StreamEvent, Usage } from "@openai/agents";

// Set before the agent loads its config; .env does not override variables that are already set.
process.env.MCP_TRANSPORT = "stdio";
process.env.NEWS_MODE = "fixtures";
const { closeMcp, generateBriefing } = await import("./briefing.ts");
after(closeMcp);

const LICENCE =
  "Halvane Semiconductors said late on Tuesday that the Commerce Department had revoked its licence to ship its HX-9 accelerator to customers in two Asian markets, effective immediately.";

type Output = ModelResponse["output"];
const call = (callId: string, name: string, args: object): Output[number] =>
  ({ type: "function_call", callId, name, arguments: JSON.stringify(args), status: "completed" }) as Output[number];
const message = (value: object): Output[number] =>
  ({
    type: "message",
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text: JSON.stringify(value) }],
  }) as Output[number];

/** A model that returns one scripted turn per request, as a non-streamed or streamed response. */
function scripted(turns: Output[]): Model & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  const next = (request: ModelRequest): ModelResponse => {
    requests.push(request);
    const output = turns[requests.length - 1];
    if (!output) throw new Error(`Unexpected model request #${requests.length}`);
    return { usage: new Usage(), output, responseId: `resp-${requests.length}` };
  };
  return {
    requests,
    async getResponse(request) {
      return next(request);
    },
    async *getStreamedResponse(request) {
      const { output, responseId } = next(request);
      const usage = { requests: 1, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
      yield { type: "response_done", response: { id: responseId ?? "resp", usage, output } } as StreamEvent;
    },
  };
}

const flag = (articleId: string, evidence: string) => ({
  articleId,
  headline: "Halvane loses export licence",
  impact: "negative",
  materiality: "high",
  why: "Two markets are closed to its main accelerator.",
  evidence,
});

test("generateBriefing runs the tools, reports progress, and verifies every citation against the MCP server", async () => {
  const model = scripted([
    [call("c1", "get_quote", { ticker: "HLVN" }), call("c2", "search_news", { query: "HLVN", days: 7 })],
    [call("c3", "get_article", { id: "hlvn-001" })],
    [
      message({
        holdings: [
          {
            ticker: "HLVN",
            name: "Halvane Semiconductors",
            price: 84.12,
            changePct: -9.4,
            summary: "Lost an export licence.",
            flags: [
              flag("hlvn-001", LICENCE),
              flag("hlvn-001", "The Commerce Department fined Halvane two billion dollars."),
              flag("nope-999", LICENCE),
            ],
          },
        ],
      }),
    ],
  ]);
  const progress: string[] = [];
  const res = await generateBriefing(["HLVN"], { model, onProgress: (e) => progress.push(e.label) });

  assert.equal(model.requests.length, 3);
  assert.equal(res.model, "custom");
  assert.equal(res.newsMode, "fixtures");
  assert.deepEqual(
    res.trace.map((t) => t.name),
    ["get_quote", "search_news", "get_article"],
  );
  assert.ok(
    res.trace.every((t) => t.output),
    "every tool call has its output",
  );
  assert.deepEqual(progress, [
    "Getting the price of HLVN",
    "Searching 7 days of news for HLVN",
    "Reading “Halvane loses export licence for advanced chips to two Asian markets”",
  ]);

  const [good, misquoted, missing] = res.holdings[0]?.flags ?? [];
  assert.equal(good?.verified, true);
  assert.equal(good?.url, "https://news.example/hlvn-001");
  assert.equal(good?.source !== null, true);
  assert.equal(misquoted?.verified, false);
  assert.equal(misquoted?.verificationNote, "Evidence is not a verbatim quote from the article");
  assert.equal(missing?.verified, false);
  assert.equal(missing?.verificationNote, "Cited article does not exist");
  assert.equal(missing?.url, null);
});

test("generateBriefing fails when the agent ends without a briefing", async () => {
  const model = scripted([[{ type: "message", role: "assistant", status: "completed", content: [] } as Output[number]]]);
  await assert.rejects(generateBriefing(["HLVN"], { model }));
});
