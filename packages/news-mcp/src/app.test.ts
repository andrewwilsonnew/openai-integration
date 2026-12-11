import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "./app.ts";
import { FixtureProvider } from "./providers/fixtures.ts";

const listTools = (headers: Record<string, string> = {}) =>
  new Request("http://mcp.test/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });

test("with a token, /mcp needs the matching bearer token", async () => {
  const app = createApp(new FixtureProvider(), { token: "s3cret", requireToken: true });
  assert.equal((await app.fetch(listTools())).status, 401);
  assert.equal((await app.fetch(listTools({ authorization: "Bearer wrong" }))).status, 401);
  const ok = await app.fetch(listTools({ authorization: "Bearer s3cret" }));
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /search_news/);
  assert.equal((await app.fetch(new Request("http://mcp.test/health"))).status, 200, "health needs no token");
  const root = await app.fetch(new Request("http://mcp.test/"));
  assert.equal(root.status, 200, "the root describes the server without a token");
  assert.match(await root.text(), /openai-integration/);
});

test("a deployment that requires a token refuses /mcp when none is configured", async () => {
  assert.equal((await createApp(new FixtureProvider(), { requireToken: true }).fetch(listTools())).status, 503);
  assert.equal((await createApp(new FixtureProvider()).fetch(listTools())).status, 200, "local servers stay open");
});
