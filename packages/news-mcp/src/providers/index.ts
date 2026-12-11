import { FinnhubProvider } from "./finnhub.ts";
import { FixtureProvider } from "./fixtures.ts";
import type { NewsProvider } from "./types.ts";

export function providerFromEnv(env = process.env): NewsProvider {
  return env.NEWS_MODE === "live" ? new FinnhubProvider(env.FINNHUB_API_KEY ?? "") : new FixtureProvider();
}
