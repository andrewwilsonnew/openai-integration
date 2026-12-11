import { snippet, type Article, type ArticleSummary, type NewsProvider, type Quote } from "./types.ts";

const BASE = "https://finnhub.io/api/v1";
const DAY_MS = 86_400_000;

interface FinnhubNews {
  id: number;
  headline: string;
  source: string;
  datetime: number;
  url: string;
  summary: string;
}

/**
 * Live data from Finnhub's free tier. Finnhub returns a summary, not the full article text,
 * so getArticle serves the summary it saw during search. Searches take a ticker, not free text.
 */
export class FinnhubProvider implements NewsProvider {
  readonly mode = "live" as const;
  private readonly seen = new Map<string, Article>();

  constructor(private readonly apiKey: string) {
    if (!apiKey) throw new Error("FINNHUB_API_KEY is required when NEWS_MODE=live");
  }

  private async get<T>(path: string, params: Record<string, string>): Promise<T> {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url, { headers: { "X-Finnhub-Token": this.apiKey } });
    if (!res.ok) throw new Error(`Finnhub ${path} returned ${res.status}`);
    return (await res.json()) as T;
  }

  async getQuote(ticker: string): Promise<Quote | null> {
    const symbol = ticker.toUpperCase();
    const [q, profile] = await Promise.all([
      this.get<{ c: number; dp: number | null; t: number }>("/quote", { symbol }),
      this.get<{ name?: string; finnhubIndustry?: string; currency?: string }>("/stock/profile2", { symbol }),
    ]);
    if (!q.t) return null; // Finnhub answers unknown symbols with zeros.
    return {
      ticker: symbol,
      name: profile.name ?? symbol,
      sector: profile.finnhubIndustry ?? null,
      currency: profile.currency ?? null,
      price: q.c,
      changePct: q.dp ?? 0,
      asOf: new Date(q.t * 1000).toISOString(),
    };
  }

  async searchNews(query: string, days: number): Promise<ArticleSummary[]> {
    const to = new Date();
    const from = new Date(to.getTime() - days * DAY_MS);
    const items = await this.get<FinnhubNews[]>("/company-news", {
      symbol: query.trim().toUpperCase(),
      from: from.toISOString().slice(0, 10),
      to: to.toISOString().slice(0, 10),
    });
    return items.slice(0, 20).map((n) => {
      const article: Article = {
        id: `fh-${n.id}`,
        headline: n.headline,
        source: n.source,
        publishedAt: new Date(n.datetime * 1000).toISOString(),
        url: n.url,
        body: n.summary,
      };
      this.seen.set(article.id, article);
      const { body: _body, ...summary } = article;
      return { ...summary, snippet: snippet(n.summary) };
    });
  }

  async getArticle(id: string): Promise<Article | null> {
    return this.seen.get(id) ?? null;
  }
}
