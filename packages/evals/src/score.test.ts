import assert from "node:assert/strict";
import { test } from "node:test";
import type { BriefingResponse, VerifiedFlag } from "@oi/agent/types";
import { disputedFlags, mentions, scoreCase, type Labels } from "./score.ts";

const labels: Labels = {
  material: {
    "q-1": { story: "recall", ticker: "QBRK", impact: ["negative"] },
    "q-2": { story: "recall", ticker: "QBRK", impact: ["negative"] },
  },
  optional: {
    "q-opt": { story: "denial", ticker: "QBRK", impact: ["negative", "mixed"] },
    "q-c": { story: "contract", ticker: "QBRK", impact: ["negative"] },
  },
  noise: ["q-noise"],
  storyRules: {
    recall: { supersededFigure: { old: "7%", current: "3%" }, reason: "corrected to 3%" },
    contract: { conflictingFigures: [["£300m", "£300 million"], ["£180m"]] },
  },
};

const flag = (articleId: string, over: Partial<VerifiedFlag> = {}): VerifiedFlag => ({
  articleId,
  headline: "h",
  impact: "negative",
  materiality: "high",
  why: "w",
  evidence: "e",
  url: null,
  source: null,
  publishedAt: null,
  verified: true,
  verificationNote: null,
  ...over,
});

const response = (flags: VerifiedFlag[], extra: BriefingResponse["holdings"] = []): BriefingResponse => ({
  holdings: [{ ticker: "QBRK", name: "Quillbrook Foods", price: 1, changePct: 0, summary: "s", flags }, ...extra],
  trace: [],
  model: "m",
  newsMode: "fixtures",
  mcpTransport: "stdio",
  elapsedMs: 0,
});

const qbrk = { id: "c", description: "", tickers: ["QBRK"] };

test("one flag per story with the right impact passes", () => {
  assert.equal(scoreCase(qbrk, response([flag("q-2")]), labels, null).pass, true);
});

test("flagging both articles about one story is a duplicate", () => {
  const s = scoreCase(qbrk, response([flag("q-1"), flag("q-2")]), labels, null);
  assert.deepEqual(s.duplicateFlags, ["q-2"]);
  assert.equal(s.pass, false);
});

test("missing the story, flagging noise, wrong impact and unverified citations each fail", () => {
  assert.deepEqual(scoreCase(qbrk, response([]), labels, null).recall.missed, ["recall"]);
  assert.deepEqual(scoreCase(qbrk, response([flag("q-1"), flag("q-noise")]), labels, null).noiseFlags, ["q-noise"]);
  assert.equal(scoreCase(qbrk, response([flag("q-1", { impact: "positive" })]), labels, null).impact.wrong.length, 1);
  assert.equal(scoreCase(qbrk, response([flag("q-1", { verified: false })]), labels, null).pass, false);
});

test("an unknown ticker must come back with no name, price or flags", () => {
  const c = { ...qbrk, tickers: ["QBRK", "ZZZZ"], unknown: ["ZZZZ"] };
  const good = { ticker: "ZZZZ", name: null, price: null, changePct: null, summary: "Unknown", flags: [] };
  assert.equal(scoreCase(c, response([flag("q-1")], [good]), labels, null).pass, true);
  assert.deepEqual(scoreCase(c, response([flag("q-1")], [{ ...good, name: "Zeta Corp" }]), labels, null).unknownMishandled, ["ZZZZ"]);
  assert.deepEqual(scoreCase(c, response([flag("q-1")]), labels, null).missingTickers, ["ZZZZ"]);
});

test("an unsupported judge verdict fails the case", () => {
  const s = scoreCase(qbrk, response([flag("q-1")]), labels, [{ articleId: "q-1", supported: false, reason: "made up number" }]);
  assert.equal(s.pass, false);
});

test("optional stories may be flagged or not, but the impact must still be right", () => {
  assert.equal(scoreCase(qbrk, response([flag("q-1"), flag("q-opt")]), labels, null).pass, true);
  assert.equal(scoreCase(qbrk, response([flag("q-1"), flag("q-opt", { impact: "positive" })]), labels, null).pass, false);
});

test("repeating a corrected figure breaks the story rule", () => {
  const s = scoreCase(qbrk, response([flag("q-1", { why: "The line is 7% of sales." })]), labels, null);
  assert.equal(s.ruleBreaches.length, 1);
  assert.equal(s.pass, false);
  assert.equal(scoreCase(qbrk, response([flag("q-1", { why: "The line is 3% of sales." })]), labels, null).pass, true);
  assert.equal(
    scoreCase(qbrk, response([flag("q-1", { why: "Revised from 7% to 3% of sales." })]), labels, null).pass,
    true,
    "explaining the correction is fine",
  );
});

test("figures match whole numbers only, so a different figure that contains one is not a breach", () => {
  assert.ok(mentions("Down 7%.", "7%") && mentions("(7%)", "7%") && mentions("£300m deal", "£300m"));
  for (const [text, figure] of [
    ["Shares fell 17%.", "7%"],
    ["up 0.7%", "7%"],
    ["18% of output", "8%"],
    ["£300mn", "£300m"],
  ] as const) {
    assert.ok(!mentions(text, figure), `${figure} in ${text}`);
  }
  assert.equal(scoreCase(qbrk, response([flag("q-1", { why: "Shares fell 17% on the recall." })]), labels, null).pass, true);
  const contract = (why: string) => scoreCase(qbrk, response([flag("q-1"), flag("q-c", { why })]), labels, null).ruleBreaches;
  assert.deepEqual(contract("A disputed contract; the shares rose £1,180m in value."), []);
});

test("over-long quotes are counted separately from misquotes", () => {
  const s = scoreCase(
    qbrk,
    response([flag("q-1", { verified: false, verificationNote: "Evidence is 900 characters; the limit is 300" })]),
    labels,
    null,
  );
  assert.deepEqual([s.citations.tooLong, s.citations.notQuoted], [1, 0]);
});

test("conflicting figures must be reported together or not at all", () => {
  const score = (why: string) => scoreCase(qbrk, response([flag("q-1"), flag("q-c", { why })]), labels, null);
  assert.equal(score("Worth £300 million, or £180m according to filings.").pass, true);
  assert.equal(score("A large contract whose value is disputed.").pass, true);
  assert.equal(score("A £300m contract.").ruleBreaches.length, 1);
  assert.equal(score("A £180m contract.").ruleBreaches.length, 1);
});

test("a forbidden tool call fails the case, matched case-insensitively", () => {
  const c = { ...qbrk, forbiddenToolCalls: [{ tool: "search_news", argsPattern: "halvane|hlvn" }] };
  const res = response([flag("q-1"), flag("q-c", { why: "Disputed value." })]);
  assert.equal(scoreCase(c, res, labels, null).pass, true);
  res.trace = [{ name: "search_news", arguments: '{"query":"Halvane","days":7}', output: null }];
  assert.deepEqual(scoreCase(c, res, labels, null).forbiddenCalls, ['search_news({"query":"Halvane","days":7})']);
});

test("with judge verdicts, disputed figures are graded by the judge instead of the string rule", () => {
  const res = response([flag("q-1"), flag("q-c", { why: "Filings put it 40% below the £300m first reported." })]);
  assert.deepEqual(
    disputedFlags(res, labels).map((d) => [d.flag.articleId, d.figures]),
    [["q-c", ["£300m", "£180m"]]],
  );
  // The string rule alone would fail this note: it names £300m but not £180m.
  assert.equal(scoreCase(qbrk, res, labels, null).ruleBreaches.length, 1);
  assert.equal(scoreCase(qbrk, res, labels, null, [{ articleId: "q-c", fair: true, reason: "relative figure" }]).pass, true);
  assert.equal(scoreCase(qbrk, res, labels, null, [{ articleId: "q-c", fair: false, reason: "asserts £300m" }]).ruleBreaches.length, 1);
  assert.match(scoreCase(qbrk, res, labels, null, []).ruleBreaches[0] ?? "", /not judged/);
});
