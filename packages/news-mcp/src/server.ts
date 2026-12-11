import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { NewsProvider } from "./providers/types.ts";

const Ticker = z
  .string()
  .regex(/^[A-Za-z.]{1,8}$/)
  .describe("Stock ticker, e.g. HLVN");

const QuoteOut = z.object({
  ticker: z.string(),
  name: z.string(),
  sector: z.string().nullable(),
  currency: z.string().nullable(),
  price: z.number(),
  changePct: z.number().describe("Percent change on the day"),
  asOf: z.string(),
});

const SummaryOut = z.object({
  id: z.string(),
  headline: z.string(),
  source: z.string(),
  publishedAt: z.string(),
  url: z.string(),
  snippet: z.string(),
});

const ArticleOut = SummaryOut.omit({ snippet: true }).extend({ body: z.string() });

const ok = <T extends object>(data: T) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data) }],
  structuredContent: data as Record<string, unknown>,
});
const notFound = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });

/** Read-only market news tools. One server instance per connection; the provider is shared. */
export function createNewsServer(provider: NewsProvider): McpServer {
  const server = new McpServer({ name: "market-news", version: "0.1.0" });
  const readOnly = { readOnlyHint: true, openWorldHint: provider.mode === "live" };

  server.registerTool(
    "get_quote",
    {
      title: "Get quote",
      description: "Latest price, daily percent change, company name and sector for a ticker.",
      inputSchema: z.object({ ticker: Ticker }),
      outputSchema: QuoteOut,
      annotations: readOnly,
    },
    async ({ ticker }) => {
      const quote = await provider.getQuote(ticker);
      return quote ? ok(QuoteOut.parse(quote)) : notFound(`No quote found for ticker ${ticker}.`);
    },
  );

  server.registerTool(
    "search_news",
    {
      title: "Search news",
      description:
        "Recent news for a ticker, newest first, with a short snippet of each article. " +
        "Matching is by keyword, so results can include stories that are not about the company. " +
        "Use get_article to read the full text before relying on a story.",
      inputSchema: z.object({
        query: z.string().min(1).describe("A ticker (preferred) or company name"),
        days: z.number().int().min(1).max(30).default(7).describe("How many days back to search"),
      }),
      outputSchema: z.object({ articles: z.array(SummaryOut) }),
      annotations: readOnly,
    },
    // Parsing strips any extra fields a provider returns; the client rejects results that do not match outputSchema.
    async ({ query, days }) => ok({ articles: z.array(SummaryOut).parse(await provider.searchNews(query, days)) }),
  );

  server.registerTool(
    "get_article",
    {
      title: "Get article",
      description: "Full text of an article by the id returned from search_news.",
      inputSchema: z.object({ id: z.string().min(1) }),
      outputSchema: ArticleOut,
      annotations: readOnly,
    },
    async ({ id }) => {
      const article = await provider.getArticle(id);
      return article ? ok(ArticleOut.parse(article)) : notFound(`No article with id ${id}.`);
    },
  );

  return server;
}
