import assert from "node:assert/strict";
import { test } from "node:test";
import type { BriefingResponse, VerifiedFlag } from "@oi/agent/types";
import { scoreCase, type Labels } from "./score.ts";

const labels: Labels = {
  material: {
    "q-1": { story: "recall", ticker: "QBRK", impact: ["negative"] },
    "q-2": { story: "recall", ticker: "QBRK", impact: ["negative"] },
  },
  noise: ["q-noise"],
};

const flag = (articleId: string, over: Partial<VerifiedFlag> = {}): VerifiedFlag => ({
  articleId, headline: "h", impact: "negative", materiality: "high", why: "w", evidence: "e",
  url: null, source: null, publishedAt: null, verified: true, verificationNote: null, ...over,
});

const response = (flags: VerifiedFlag[], extra: BriefingResponse["holdings"] = []): BriefingResponse => ({
  holdings: [{ ticker: "QBRK", name: "Quillbrook Foods", price: 1, changePct: 0, summary: "s", flags }, ...extra],
  trace: [], model: "m", newsMode: "fixtures", mcpTransport: "stdio", elapsedMs: 0,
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
