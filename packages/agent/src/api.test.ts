import assert from "node:assert/strict";
import { test } from "node:test";
import { createApi } from "./api.ts";
import type { BriefingResponse, ProgressEvent } from "./types.ts";

const briefing: BriefingResponse = { holdings: [], trace: [], model: "m", newsMode: "fixtures", mcpTransport: "stdio", elapsedMs: 1 };
const info = () => ({ model: "m", newsMode: "fixtures", mcpTransport: "stdio", hasApiKey: false });
const post = (path: string, body: unknown) =>
  new Request(`http://api.test${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** The (event, data) pairs in a server-sent-events body. */
async function events(res: Response) {
  return (await res.text())
    .split("\n\n")
    .filter((block) => block.trim())
    .map((block) => {
      const field = (name: string) => block.match(new RegExp(`^${name}: ?(.*)$`, "m"))?.[1] ?? "";
      return { event: field("event"), data: JSON.parse(field("data")) as unknown };
    });
}

test("GET /api/config reports what the API is running against", async () => {
  const res = await createApi({ generate: async () => briefing, info }).request("/api/config");
  assert.deepEqual(await res.json(), info());
});

test("POST /api/briefing returns the briefing for normalised, de-duplicated tickers", async () => {
  let asked: string[] = [];
  const app = createApi({
    info,
    generate: async (t) => {
      asked = t;
      return briefing;
    },
  });
  const res = await app.fetch(post("/api/briefing", { tickers: ["hlvn", "HLVN", " mrdw "] }));
  assert.equal(res.status, 200);
  assert.deepEqual(asked, ["HLVN", "MRDW"]);
  assert.deepEqual(await res.json(), briefing);
});

test("bad requests get a 400 naming the problem, on both routes", async () => {
  const app = createApi({ info, generate: async () => assert.fail("should not run") });
  for (const path of ["/api/briefing", "/api/briefing/stream"]) {
    const bad = await app.fetch(post(path, { tickers: ["not a ticker"] }));
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as { error: string }).error, /1-8 letters/);
    const notJson = await app.fetch(new Request(`http://api.test${path}`, { method: "POST", body: "{" }));
    assert.equal(notJson.status, 400);
  }
});

test("agent failures become a 500 with the message, and are logged", async () => {
  const logged: unknown[] = [];
  const app = createApi({ info, log: (e) => logged.push(e), generate: async () => Promise.reject(new Error("model unavailable")) });
  const res = await app.fetch(post("/api/briefing", { tickers: ["HLVN"] }));
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "model unavailable" });
  assert.equal(logged.length, 1);
});

test("the stream sends progress events, then the briefing", async () => {
  const step: ProgressEvent = { tool: "get_quote", label: "Getting the price of HLVN" };
  const app = createApi({
    info,
    generate: async (_t, opts) => {
      opts?.onProgress?.(step);
      return briefing;
    },
  });
  const res = await app.fetch(post("/api/briefing/stream", { tickers: ["HLVN"] }));
  assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
  assert.deepEqual(await events(res), [
    { event: "progress", data: step },
    { event: "briefing", data: briefing },
  ]);
});

test("the stream reports a failure as an error event", async () => {
  const app = createApi({ info, log: () => {}, generate: async () => Promise.reject("boom") });
  const res = await app.fetch(post("/api/briefing/stream", { tickers: ["HLVN"] }));
  assert.deepEqual(await events(res), [{ event: "error", data: { error: "boom" } }]);
});
