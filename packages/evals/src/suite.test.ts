import assert from "node:assert/strict";
import { test } from "node:test";
import type OpenAI from "openai";
import type { BriefingResponse, VerifiedFlag } from "@oi/agent/types";
import { calibrateDisputeJudge } from "./calibration.ts";
import type { EvalCase, Labels } from "./score.ts";
import { runSuite, summarise } from "./suite.ts";

const labels: Labels = {
  material: {
    "hlvn-001": { story: "licence", ticker: "HLVN", impact: ["negative"] },
    "hlvn-002": { story: "contract", ticker: "HLVN", impact: ["positive"] },
  },
  noise: ["hlvn-003"],
};
const articleOf = (id: string) => ({ headline: id, source: "Wire", publishedAt: "2026-12-09", body: "Body." });

const flag = (articleId: string, impact: VerifiedFlag["impact"]): VerifiedFlag => ({
  articleId,
  headline: articleId,
  impact,
  materiality: "high",
  why: "Matters.",
  evidence: "Body.",
  url: `https://news.example/${articleId}`,
  source: "Wire",
  publishedAt: "2026-12-09",
  verified: true,
  verificationNote: null,
});

const briefing = (flags: VerifiedFlag[], newsMode: BriefingResponse["newsMode"] = "fixtures"): BriefingResponse => ({
  holdings: [{ ticker: "HLVN", name: "Halvane", price: 1, changePct: 0, summary: "s", flags }],
  trace: [{ name: "get_quote", arguments: "{}", output: "{}" }],
  model: "m",
  newsMode,
  mcpTransport: "stdio",
  elapsedMs: 1500,
});

/** A judge client that calls every flag grounded and every dispute fair. */
const agreeableJudge = {
  responses: { parse: async () => ({ output_parsed: { supported: true, fair: true, reason: "ok" } }) },
} as unknown as OpenAI;

const cases: EvalCase[] = [
  { id: "good", description: "", tickers: ["HLVN"] },
  { id: "misses", description: "", tickers: ["HLVN"] },
  { id: "live", description: "", tickers: ["HLVN"] },
  { id: "crashes", description: "", tickers: ["HLVN"] },
];

const byCase: Record<string, () => Promise<BriefingResponse>> = {
  good: async () => briefing([flag("hlvn-001", "negative"), flag("hlvn-002", "positive")]),
  misses: async () => briefing([flag("hlvn-001", "negative"), flag("hlvn-003", "negative")]),
  live: async () => briefing([], "live"),
  crashes: async () => Promise.reject(new Error("rate limited")),
};

test("runSuite scores every run in case order, judging each one, and reports errors as results", async () => {
  const lines: string[] = [];
  let calls = 0;
  const results = await runSuite(cases, {
    repeats: 2,
    concurrency: 3,
    judge: { client: agreeableJudge, model: "judge" },
    labels,
    articleOf,
    log: (l) => lines.push(l),
    // Every case uses the same tickers, so tell them apart by call order: two runs of each case, in order.
    generate: async () => {
      const id = cases[Math.floor(calls++ / 2)]?.id ?? "";
      const run = byCase[id];
      if (!run) throw new Error(`no script for ${id}`);
      return run();
    },
  });

  assert.deepEqual(
    results.map((r) => `${r.case}#${r.run}`),
    ["good#1", "good#2", "misses#1", "misses#2", "live#1", "live#2", "crashes#1", "crashes#2"],
  );
  const good = results[0];
  assert.equal(good?.score?.pass, true);
  assert.equal(good?.score?.judge?.supported, 2);
  assert.equal(good?.toolCalls, 1);
  assert.equal(results[2]?.score?.pass, false);
  assert.deepEqual(results[4]?.error, "Evals must run against fixtures");
  assert.equal(results[6]?.score, null);
  assert.equal(results[6]?.error, "rate limited");

  assert.ok(lines.some((l) => /^good #1 … PASS \(1\.5s, 1 tool calls\)$/.test(l)));
  assert.ok(lines.some((l) => l.startsWith("misses #1 … FAIL")));
  const failureDetail = lines.find((l) => l.includes('"missed"'));
  assert.match(failureDetail ?? "", /"noiseFlags": \[\s+"hlvn-003"/, "a failing run prints only what failed, indented");
  assert.doesNotMatch(failureDetail ?? "", /duplicateFlags/);
  assert.ok(lines.includes("crashes #2 … ERROR rate limited"));

  const summary = summarise(results, true);
  assert.equal(summary[0], "Runs passed:        2/8");
  assert.equal(summary[1], "Material recall:    75% (6/8)");
  assert.equal(summary[2], "Noise flags:        2");
  assert.equal(summary.at(-1), "Judge: grounded:    100% (8/8)");
});

test("without a judge, runs are scored on the rules alone and the summary leaves the judge out", async () => {
  const results = await runSuite([cases[0] as EvalCase], {
    repeats: 1,
    concurrency: 1,
    judge: null,
    labels,
    articleOf,
    log: () => {},
    generate: byCase.good as () => Promise<BriefingResponse>,
  });
  assert.equal(results[0]?.score?.pass, true);
  assert.equal(results[0]?.score?.judge, null);
  const summary = summarise(results, false);
  assert.ok(!summary.some((l) => l.startsWith("Judge")));
  assert.deepEqual(summarise([], false)[1], "Material recall:    n/a");
});

test("calibrateDisputeJudge asks about each example per repeat and lists verdicts that disagree with the label", async () => {
  let asked = 0;
  const client = {
    responses: { parse: async () => ({ output_parsed: { fair: asked++ % 2 === 0, reason: "because" } }) },
  } as unknown as OpenAI;
  const examples = [
    { why: "Worth £300m.", figures: ["£300m", "£180m"], fair: false, note: "asserts one figure" },
    { why: "£300m or £180m.", figures: ["£300m", "£180m"], fair: false, note: "gives both" },
  ];
  const { total, wrong } = await calibrateDisputeJudge(client, "judge", examples, 2);
  assert.equal(total, 4);
  assert.equal(asked, 4);
  assert.deepEqual(wrong, [
    "WRONG (asserts one figure): expected unfair, judge said fair: because",
    "WRONG (asserts one figure): expected unfair, judge said fair: because",
  ]);
});
