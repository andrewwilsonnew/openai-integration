import assert from "node:assert/strict";
import { test } from "node:test";
import type OpenAI from "openai";
import type { VerifiedFlag } from "@oi/agent/types";
import { type JudgedArticle, judgeDisputes, judgeFlags } from "./judge.ts";

interface Request {
  model: string;
  instructions: string;
  input: string;
}

/** An OpenAI client whose responses.parse returns the given verdicts in order, recording each request. */
function fakeClient(verdicts: unknown[]) {
  const requests: Request[] = [];
  const client = {
    responses: {
      parse: async (req: Request) => {
        requests.push(req);
        return { output_parsed: verdicts[requests.length - 1] ?? null };
      },
    },
  } as unknown as OpenAI;
  return { client, requests };
}

const article = (headline: string, body: string): JudgedArticle => ({ headline, source: "Ledger Wire", publishedAt: "2026-12-09", body });
const articles: Record<string, JudgedArticle> = {
  "a-1": article("Contract won", "Pellinor won a £300m contract."),
  "a-2": article("Contract smaller", "Filings put it at £180m."),
};
const articleOf = (id: string) => articles[id] ?? null;
const flag = (articleId: string, why = "Won a contract.") => ({ articleId, impact: "positive", why }) as VerifiedFlag;

test("judgeFlags shows the judge the cited article, other articles read and search snippets not opened", async () => {
  const { client, requests } = fakeClient([{ supported: true, reason: "Stated in the article." }]);
  const seen = {
    read: ["a-1", "a-2", "gone"],
    snippets: [
      { id: "a-1", headline: "Contract won", source: "Ledger Wire", publishedAt: "2026-12-09", snippet: "cited, so not repeated" },
      { id: "a-2", headline: "Contract smaller", source: "Ledger Wire", publishedAt: "2026-12-09", snippet: "read, so not repeated" },
      { id: "s-9", headline: "Analysts react", source: "Northgate", publishedAt: "2026-12-10", snippet: "Shares rose 5%." },
    ],
  };
  const [verdict] = await judgeFlags(client, "judge-model", [flag("a-1")], articleOf, seen);

  assert.deepEqual(verdict, { articleId: "a-1", supported: true, reason: "Stated in the article." });
  const [req] = requests;
  assert.equal(req?.model, "judge-model");
  assert.match(req?.instructions ?? "", /financial analyst's note/);
  const input = req?.input ?? "";
  assert.match(input, /CITED ARTICLE:\n\[a-1\] "Contract won" \(Ledger Wire, 2026-12-09\)\nPellinor won a £300m contract\./);
  assert.match(input, /OTHER ARTICLES THE ANALYST READ:\n\[a-2\]/);
  assert.match(input, /\[s-9\] "Analysts react" \(Northgate, 2026-12-10\)\nShares rose 5%\./);
  assert.doesNotMatch(input, /not repeated/);
  assert.match(input, /ANALYST NOTE:\nImpact: positive\nWon a contract\./);
});

test("judgeFlags says (none) when there is nothing else, and fails missing articles without asking", async () => {
  const { client, requests } = fakeClient([null]);
  const verdicts = await judgeFlags(client, "m", [flag("missing"), flag("a-1")], articleOf, { read: [], snippets: [] });
  assert.deepEqual(verdicts, [
    { articleId: "missing", supported: false, reason: "Cited article does not exist" },
    { articleId: "a-1", supported: false, reason: "Judge returned no verdict" },
  ]);
  assert.equal(requests.length, 1);
  assert.match(requests[0]?.input ?? "", /READ:\n\(none\)[\s\S]*snippet only\):\n\(none\)/);
});

test("judgeDisputes gives the judge the conflicting figures and the note", async () => {
  const { client, requests } = fakeClient([{ fair: false, reason: "Asserts £300m." }]);
  const items = [
    { flag: flag("a-1", "Won a £300m contract."), figures: ["£300m", "£180m"], reason: "Filings disagree" },
    { flag: flag("a-2"), figures: ["£300m", "£180m"], reason: "Filings disagree" },
  ];
  assert.deepEqual(await judgeDisputes(client, "m", items), [
    { articleId: "a-1", fair: false, reason: "Asserts £300m." },
    { articleId: "a-2", fair: false, reason: "Judge returned no verdict" },
  ]);
  assert.match(
    requests[0]?.input ?? "",
    /CONFLICTING FIGURES: £300m vs £180m\nCONTEXT: Filings disagree\n\nANALYST NOTE:\nWon a £300m contract\./,
  );
  assert.match(requests[0]?.instructions ?? "", /Sources disagree on a figure/);
});
