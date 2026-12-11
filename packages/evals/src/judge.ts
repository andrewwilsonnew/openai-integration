import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import type { VerifiedFlag } from "@oi/agent/types";
import type { Judgement } from "./score.ts";

const Verdict = z.object({
  supported: z.boolean().describe("True only if every factual claim in the analysis is stated in or directly implied by the article"),
  reason: z.string().describe("One sentence. If unsupported, name the claim that is not backed by the article."),
});

const RUBRIC = `You grade a financial analyst's note against the source article.
The note is supported only if every factual claim in it (numbers, events, dates, causes) is stated in or directly implied by the article.
Reasonable inference about why the news matters to a shareholder is allowed; new facts, figures or exaggerations are not.`;

/** Model-graded check that each flag's "why" is grounded in the article it cites. */
export async function judgeFlags(client: OpenAI, model: string, flags: VerifiedFlag[], articleBody: (id: string) => string | null): Promise<Judgement[]> {
  return Promise.all(
    flags.map(async (f) => {
      const body = articleBody(f.articleId);
      if (body === null) return { articleId: f.articleId, supported: false, reason: "Cited article does not exist" };
      const res = await client.responses.parse({
        model,
        instructions: RUBRIC,
        input: `ARTICLE:\n${body}\n\nANALYST NOTE:\nImpact: ${f.impact}\n${f.why}`,
        text: { format: zodTextFormat(Verdict, "verdict") },
      });
      const v = res.output_parsed;
      return v ? { articleId: f.articleId, ...v } : { articleId: f.articleId, supported: false, reason: "Judge returned no verdict" };
    }),
  );
}
