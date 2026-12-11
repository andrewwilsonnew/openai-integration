import { z } from "zod";

/** What the model must return. Every field is required (nullable where absent) for strict structured outputs. */
export const Flag = z.object({
  articleId: z.string().describe("The id from search_news / get_article"),
  headline: z.string(),
  impact: z.enum(["positive", "negative", "mixed"]),
  materiality: z.enum(["high", "medium"]),
  why: z.string().describe("One or two sentences on why this matters to someone holding the stock"),
  evidence: z
    .string()
    .describe(
      "The single sentence (or two at most, under 300 characters) from the article body that best supports the why, copied verbatim",
    ),
});

export const Holding = z.object({
  ticker: z.string(),
  name: z.string().nullable().describe("Company name from get_quote, or null if the ticker was not found"),
  price: z.number().nullable(),
  changePct: z.number().nullable(),
  summary: z.string().describe("One sentence on what matters for this holding today, or that nothing material happened"),
  flags: z.array(Flag).describe("Material stories only, one per underlying story, most important first. Empty if nothing is material."),
});

export const Briefing = z.object({ holdings: z.array(Holding) });

export type Flag = z.infer<typeof Flag>;
export type Briefing = z.infer<typeof Briefing>;

/** A flag after the server has checked it against the MCP server's copy of the article. */
export interface VerifiedFlag extends Flag {
  url: string | null;
  source: string | null;
  publishedAt: string | null;
  /** The cited article exists and the evidence appears in it verbatim (ignoring case and whitespace). */
  verified: boolean;
  verificationNote: string | null;
}

export interface VerifiedHolding extends Omit<z.infer<typeof Holding>, "flags"> {
  flags: VerifiedFlag[];
}

export interface ToolCallTrace {
  name: string;
  arguments: string;
  output: string | null;
}

/** Sent while the agent works, one per tool call, so the UI can show what it is doing. */
export interface ProgressEvent {
  tool: string;
  /** A short human-readable description, e.g. "Reading “Halvane loses export licence…”". */
  label: string;
}

export interface BriefingResponse {
  holdings: VerifiedHolding[];
  trace: ToolCallTrace[];
  model: string;
  newsMode: "fixtures" | "live";
  mcpTransport: "stdio" | "http" | "hosted";
  elapsedMs: number;
}

export const BriefingRequest = z.object({
  tickers: z
    .array(
      z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z.]{1,8}$/, "Tickers are 1-8 letters"),
    )
    .min(1)
    .max(8)
    .transform((t) => [...new Set(t)]),
});
