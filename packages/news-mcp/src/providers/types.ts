export interface Quote {
  ticker: string;
  name: string;
  sector: string | null;
  currency: string | null;
  price: number;
  changePct: number;
  asOf: string;
}

export interface ArticleSummary {
  id: string;
  headline: string;
  source: string;
  publishedAt: string;
  url: string;
  snippet: string;
}

export interface Article extends Omit<ArticleSummary, "snippet"> {
  body: string;
}

/** Where the MCP tools get their data. Implementations: the fictional fixture market and Finnhub. */
export interface NewsProvider {
  readonly mode: "fixtures" | "live";
  getQuote(ticker: string): Promise<Quote | null>;
  searchNews(query: string, days: number): Promise<ArticleSummary[]>;
  getArticle(id: string): Promise<Article | null>;
}

export const snippet = (text: string, max = 240) => (text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`);
