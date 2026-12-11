import assert from "node:assert/strict";
import { test } from "node:test";
import { createSite, SlidingWindow, takeOne } from "./site.ts";

const ok = (name: string) => ({ fetch: async () => new Response(name) });

function site({ allow = true, budget = true } = {}) {
  const calls = { allow: [] as string[], budget: 0 };
  const handler = createSite({
    api: ok("api"),
    assets: ok("assets"),
    allow: async (address) => {
      calls.allow.push(address);
      return allow;
    },
    takeFromBudget: async () => {
      calls.budget++;
      return budget;
    },
  });
  return { handler, calls };
}

const briefing = (body: unknown, address = "198.51.100.1") =>
  new Request("https://demo.test/api/briefing/stream", {
    method: "POST",
    headers: { "content-type": "application/json", "cf-connecting-ip": address },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

test("pages come from the static assets, and other API routes are not limited", async () => {
  const { handler, calls } = site({ allow: false, budget: false });
  assert.equal(await (await handler(new Request("https://demo.test/"))).text(), "assets");
  assert.equal(await (await handler(new Request("https://demo.test/api/config"))).text(), "api");
  assert.deepEqual(calls, { allow: [], budget: 0 });
});

test("a valid briefing request is rate limited by address, then takes one from the daily budget", async () => {
  const { handler, calls } = site();
  const res = await handler(briefing({ tickers: ["HLVN"] }));
  assert.equal(await res.text(), "api");
  assert.deepEqual(calls, { allow: ["198.51.100.1"], budget: 1 });
});

test("over the rate limit: 429, and the daily budget is untouched", async () => {
  const { handler, calls } = site({ allow: false });
  const res = await handler(briefing({ tickers: ["HLVN"] }));
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "60");
  assert.match(((await res.json()) as { error: string }).error, /Too many briefings from your address/);
  assert.equal(calls.budget, 0);
});

test("budget used up: 429 saying when it resets", async () => {
  const res = await site({ budget: false }).handler(briefing({ tickers: ["HLVN"] }));
  assert.equal(res.status, 429);
  assert.match(((await res.json()) as { error: string }).error, /midnight UTC/);
});

test("malformed requests reach the API for its 400 without using anyone's allowance", async () => {
  const { handler, calls } = site();
  for (const body of ["{", { tickers: [] }, { tickers: ["not a ticker"] }]) {
    assert.equal(await (await handler(briefing(body))).text(), "api");
  }
  assert.deepEqual(calls, { allow: [], budget: 0 });
});

test("the daily count resets each UTC day", async () => {
  const counts = new Map<string, number>();
  const store = { get: async (k: string) => counts.get(k), put: async (k: string, v: number) => void counts.set(k, v) };
  const day1 = new Date("2026-12-11T23:59:00Z");
  assert.equal(await takeOne(store, 2, day1), true);
  assert.equal(await takeOne(store, 2, day1), true);
  assert.equal(await takeOne(store, 2, day1), false);
  assert.equal(await takeOne(store, 2, new Date("2026-12-12T00:00:01Z")), true);
  assert.deepEqual(Object.fromEntries(counts), { "2026-12-11": 2, "2026-12-12": 1 });
});

test("the per-address limit is exact: the 4th briefing in a minute is refused, per address", () => {
  const window = new SlidingWindow(60_000);
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(window.allow("a", 3, t0 + i * 1000), true);
  assert.equal(window.allow("a", 3, t0 + 3000), false);
  assert.equal(window.allow("a", 3, t0 + 59_999), false, "still inside the minute");
  assert.equal(window.allow("b", 3, t0 + 3000), true, "other addresses are unaffected");
});

test("refused attempts don't count, so a client is let back in once its oldest briefing leaves the window", () => {
  const window = new SlidingWindow(60_000);
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) window.allow("a", 3, t0 + i * 1000);
  for (let i = 0; i < 50; i++) assert.equal(window.allow("a", 3, t0 + 10_000 + i), false);
  assert.equal(window.allow("a", 3, t0 + 60_001), true, "the briefing at t0 has left the window");
  assert.equal(window.allow("a", 3, t0 + 60_002), false, "the ones at t0+1s and t0+2s still count");
});

test("addresses with no recent briefings are forgotten once there are many", () => {
  const window = new SlidingWindow(60_000);
  for (let i = 0; i <= 10_000; i++) window.allow(`old-${i}`, 3, 0);
  assert.equal(window.size, 10_001);
  window.allow("new", 3, 120_000);
  assert.equal(window.size, 1);
});
