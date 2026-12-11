import { readFileSync } from "node:fs";
import { snippet, type Article, type ArticleSummary, type NewsProvider, type Quote } from "./types.ts";

export interface Market {
  now: string;
  companies: { ticker: string; name: string; sector: string; currency: string; price: number; changePct: number }[];
  articles: { id: string; tickers: string[]; headline: string; source: string; publishedAt: string; body: string }[];
}

const DAY_MS = 86_400_000;

/**
 * A fictional market with a fixed clock, so agent runs and evals are reproducible.
 * Search behaves like a keyword news API: a ticker expands to the company's first name word,
 * so "HLVN" also finds the unrelated "Halvane Park" story. That noise is deliberate.
 */
export class FixtureProvider implements NewsProvider {
  readonly mode = "fixtures" as const;
  /** Pass the market data directly (the Worker bundles it); by default it is read from fixtures/market.json. */
  constructor(private readonly market: Market = readMarket()) {}

  async getQuote(ticker: string): Promise<Quote | null> {
    const c = this.market.companies.find((c) => c.ticker === ticker.toUpperCase());
    return c ? { ...c, asOf: this.market.now } : null;
  }

  async searchNews(query: string, days: number): Promise<ArticleSummary[]> {
    const company = this.market.companies.find((c) => c.ticker === query.trim().toUpperCase());
    const terms = (company?.name.split(" ")[0] ?? query).toLowerCase().split(/\s+/).filter(Boolean);
    const since = Date.parse(this.market.now) - days * DAY_MS;
    return this.market.articles
      .filter((a) => Date.parse(a.publishedAt) >= since && Date.parse(a.publishedAt) <= Date.parse(this.market.now))
      .filter((a) => {
        const text = `${a.headline} ${a.body}`.toLowerCase();
        return terms.every((t) => text.includes(t));
      })
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .map((a) => ({
        id: a.id,
        headline: a.headline,
        source: a.source,
        publishedAt: a.publishedAt,
        url: urlFor(a.id),
        snippet: snippet(a.body),
      }));
  }

  async getArticle(id: string): Promise<Article | null> {
    const a = this.market.articles.find((a) => a.id === id);
    return a ? { id: a.id, headline: a.headline, source: a.source, publishedAt: a.publishedAt, url: urlFor(a.id), body: a.body } : null;
  }
}

const urlFor = (id: string) => `https://news.example/${id}`;

function readMarket(): Market {
  return JSON.parse(readFileSync(new URL("../../fixtures/market.json", import.meta.url), "utf8")) as Market;
}
