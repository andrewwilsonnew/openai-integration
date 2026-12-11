import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { FinnhubProvider } from "./finnhub.ts";
import { providerFromEnv } from "./index.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answer Finnhub requests from a table keyed by path, recording each request. */
function stubFinnhub(routes: Record<string, unknown>, status = 200) {
  const requests: { url: URL; token: string | null }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    requests.push({ url, token: new Headers(init?.headers).get("x-finnhub-token") });
    const body = routes[url.pathname.replace("/api/v1", "")];
    return new Response(JSON.stringify(body ?? {}), { status });
  }) as typeof fetch;
  return requests;
}

test("a Finnhub key is required", () => {
  assert.throws(() => new FinnhubProvider(""), /FINNHUB_API_KEY/);
  assert.equal(providerFromEnv({ NEWS_MODE: "live", FINNHUB_API_KEY: "k" }).mode, "live");
  assert.equal(providerFromEnv({}).mode, "fixtures");
});

test("getQuote combines the quote and the company profile, sending the key as a header", async () => {
  const requests = stubFinnhub({
    "/quote": { c: 101.5, dp: -2.25, t: 1_765_353_600 },
    "/stock/profile2": { name: "NVIDIA Corp", finnhubIndustry: "Semiconductors", currency: "USD" },
  });
  assert.deepEqual(await new FinnhubProvider("k").getQuote("nvda"), {
    ticker: "NVDA",
    name: "NVIDIA Corp",
    sector: "Semiconductors",
    currency: "USD",
    price: 101.5,
    changePct: -2.25,
    asOf: "2025-12-10T08:00:00.000Z",
  });
  assert.ok(requests.every((r) => r.token === "k" && r.url.searchParams.get("symbol") === "NVDA"));
  assert.ok(
    requests.every((r) => !r.url.search.includes("token")),
    "the key never goes in the URL",
  );
});

test("getQuote falls back when the profile is empty, and returns null for unknown symbols", async () => {
  stubFinnhub({ "/quote": { c: 5, dp: null, t: 1_765_353_600 }, "/stock/profile2": {} });
  const q = await new FinnhubProvider("k").getQuote("ABC");
  assert.deepEqual([q?.name, q?.sector, q?.currency, q?.changePct], ["ABC", null, null, 0]);
  stubFinnhub({ "/quote": { c: 0, dp: null, t: 0 }, "/stock/profile2": {} });
  assert.equal(await new FinnhubProvider("k").getQuote("ZZZZ"), null);
});

test("searchNews returns summaries, and getArticle serves what search saw", async () => {
  const item = (id: number) => ({
    id,
    headline: `H${id}`,
    source: "Reuters",
    datetime: 1_765_353_600,
    url: `https://x/${id}`,
    summary: `Summary ${id}.`,
  });
  const requests = stubFinnhub({ "/company-news": Array.from({ length: 25 }, (_, i) => item(i)) });
  const finnhub = new FinnhubProvider("k");
  const results = await finnhub.searchNews(" nvda ", 7);

  assert.equal(results.length, 20, "capped at 20");
  assert.deepEqual(results[0], {
    id: "fh-0",
    headline: "H0",
    source: "Reuters",
    publishedAt: "2025-12-10T08:00:00.000Z",
    url: "https://x/0",
    snippet: "Summary 0.",
  });
  const params = requests[0]?.url.searchParams;
  assert.equal(params?.get("symbol"), "NVDA");
  const days = (Date.parse(params?.get("to") ?? "") - Date.parse(params?.get("from") ?? "")) / 86_400_000;
  assert.equal(days, 7);

  assert.equal((await finnhub.getArticle("fh-3"))?.body, "Summary 3.");
  assert.equal(await finnhub.getArticle("fh-24"), null, "not returned by search, so not served");
});

test("Finnhub errors name the endpoint and status", async () => {
  stubFinnhub({}, 429);
  await assert.rejects(new FinnhubProvider("k").searchNews("NVDA", 7), /Finnhub \/company-news returned 429/);
});
