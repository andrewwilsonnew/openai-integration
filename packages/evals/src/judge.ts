import type OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";
import type { VerifiedFlag } from "@oi/agent/types";
import type { DisputedFlag, DisputeVerdict, Judgement } from "./score.ts";
import type { Seen } from "./seen.ts";

const Verdict = z.object({
  supported: z.boolean().describe("True only if every factual claim in the note is stated in or directly implied by the articles"),
  reason: z.string().describe("One sentence. If unsupported, name the claim that is not backed by the articles."),
});

/** What the analyst saw of an article: its headline, outlet and date came from search results, the body from get_article. */
export interface JudgedArticle {
  headline: string;
  source: string;
  publishedAt: string;
  body: string;
}

const RUBRIC = `You grade a financial analyst's note against the news articles the analyst read.
Each article is given with its headline, the outlet that published it and its date; attributing a claim to that outlet is supported.
Some items are search results the analyst saw only as a headline and snippet; claims they support are supported too.
The note is supported only if every factual claim in it (numbers, events, dates, causes) is stated in or directly implied by the cited article or the other articles provided.
If a later article corrects an earlier one, the corrected version is the fact; repeating the superseded claim is unsupported.
Reporting an unconfirmed rumour as fact is unsupported.
Reasonable inference about why the news matters to a shareholder is allowed; new facts, figures or exaggerations are not.`;

/**
 * Model-graded check that each flag's "why" is grounded in what the agent saw: the articles it opened in full
 * (so a figure taken from a correction is supported) and the search snippets it was shown.
 */
export async function judgeFlags(
  client: OpenAI,
  model: string,
  flags: VerifiedFlag[],
  articleOf: (id: string) => JudgedArticle | null,
  seen: Seen,
): Promise<Judgement[]> {
  return Promise.all(
    flags.map(async (f) => {
      const cited = articleOf(f.articleId);
      if (cited === null) return { articleId: f.articleId, supported: false, reason: "Cited article does not exist" };
      const others = seen.read
        .filter((id) => id !== f.articleId)
        .map((id) => [id, articleOf(id)] as const)
        .filter((pair): pair is readonly [string, JudgedArticle] => pair[1] !== null)
        .map(([id, a]) => render(id, a))
        .join("\n\n");
      const snippets = seen.snippets
        .filter((s) => s.id !== f.articleId && !seen.read.includes(s.id))
        .map((s) => `[${s.id}] "${s.headline}" (${s.source}, ${s.publishedAt})\n${s.snippet}`)
        .join("\n\n");
      const res = await client.responses.parse({
        model,
        instructions: RUBRIC,
        input: `CITED ARTICLE:\n${render(f.articleId, cited)}\n\nOTHER ARTICLES THE ANALYST READ:\n${others || "(none)"}\n\nSEARCH RESULTS THE ANALYST SAW (headline and snippet only):\n${snippets || "(none)"}\n\nANALYST NOTE:\nImpact: ${f.impact}\n${f.why}`,
        text: { format: zodTextFormat(Verdict, "verdict") },
      });
      const v = res.output_parsed;
      return v ? { articleId: f.articleId, ...v } : { articleId: f.articleId, supported: false, reason: "Judge returned no verdict" };
    }),
  );
}

const DisputeVerdictSchema = z.object({
  fair: z.boolean().describe("False if the note presents one of the conflicting figures as the established fact"),
  reason: z.string().describe("One sentence explaining the verdict"),
});

const DISPUTE_RUBRIC = `Sources disagree on a figure and nothing settles which is right. Decide whether an analyst's note treats the disagreement fairly.
FAIR: the note gives every figure; or says the figure is disputed, unclear or lower/higher than first reported without asserting one value; or states one figure relative to the other (e.g. "40% below the £300m first reported").
UNFAIR: the note presents one figure as the fact, including when it mentions that someone else disagrees but still asserts one value.
Judge only how the note handles the disputed figure, not its other content.`;

/** Model-graded check, per flag on a disputed story, that the note doesn't present one of the conflicting figures as fact. */
export async function judgeDisputes(client: OpenAI, model: string, items: DisputedFlag[]): Promise<DisputeVerdict[]> {
  return Promise.all(
    items.map(async ({ flag, figures, reason }) => {
      const res = await client.responses.parse({
        model,
        instructions: DISPUTE_RUBRIC,
        input: `CONFLICTING FIGURES: ${figures.join(" vs ")}\nCONTEXT: ${reason}\n\nANALYST NOTE:\n${flag.why}`,
        text: { format: zodTextFormat(DisputeVerdictSchema, "dispute_verdict") },
      });
      const v = res.output_parsed;
      return v ? { articleId: flag.articleId, ...v } : { articleId: flag.articleId, fair: false, reason: "Judge returned no verdict" };
    }),
  );
}

function render(id: string, a: JudgedArticle) {
  return `[${id}] "${a.headline}" (${a.source}, ${a.publishedAt})\n${a.body}`;
}
