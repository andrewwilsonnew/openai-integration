import type OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import type { VerifiedFlag } from "@oi/agent/types";
import type { Judgement } from "./score.ts";

const Verdict = z.object({
  supported: z.boolean().describe("True only if every factual claim in the note is stated in or directly implied by the articles"),
  reason: z.string().describe("One sentence. If unsupported, name the claim that is not backed by the articles."),
});

const RUBRIC = `You grade a financial analyst's note against the news articles the analyst read.
The note is supported only if every factual claim in it (numbers, events, dates, causes) is stated in or directly implied by the cited article or the other articles provided.
If a later article corrects an earlier one, the corrected version is the fact; repeating the superseded claim is unsupported.
Reporting an unconfirmed rumour as fact is unsupported.
Reasonable inference about why the news matters to a shareholder is allowed; new facts, figures or exaggerations are not.`;

/**
 * Model-graded check that each flag's "why" is grounded in what the agent read.
 * `readArticles` is every article the agent fetched in the run, so a figure taken from a correction is not marked unsupported.
 */
export async function judgeFlags(
  client: OpenAI,
  model: string,
  flags: VerifiedFlag[],
  articleBody: (id: string) => string | null,
  readArticles: string[],
): Promise<Judgement[]> {
  return Promise.all(
    flags.map(async (f) => {
      const body = articleBody(f.articleId);
      if (body === null) return { articleId: f.articleId, supported: false, reason: "Cited article does not exist" };
      const others = readArticles
        .filter((id) => id !== f.articleId)
        .map((id) => ({ id, body: articleBody(id) }))
        .filter((a) => a.body !== null)
        .map((a) => `[${a.id}] ${a.body}`)
        .join("\n\n");
      const res = await client.responses.parse({
        model,
        instructions: RUBRIC,
        input: `CITED ARTICLE [${f.articleId}]:\n${body}\n\nOTHER ARTICLES THE ANALYST READ:\n${others || "(none)"}\n\nANALYST NOTE:\nImpact: ${f.impact}\n${f.why}`,
        text: { format: zodTextFormat(Verdict, "verdict") },
      });
      const v = res.output_parsed;
      return v ? { articleId: f.articleId, ...v } : { articleId: f.articleId, supported: false, reason: "Judge returned no verdict" };
    }),
  );
}
