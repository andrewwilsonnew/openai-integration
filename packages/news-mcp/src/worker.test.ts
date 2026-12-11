import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./worker.ts";

const listTools = (token?: string) =>
  new Request("https://worker.test/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });

test("the Worker serves the bundled demo market behind the MCP_TOKEN secret", async () => {
  const health = await worker.fetch(new Request("https://worker.test/health"), { MCP_TOKEN: "t1" });
  assert.deepEqual(await health.json(), { ok: true, mode: "fixtures" });
  assert.equal((await worker.fetch(listTools(), { MCP_TOKEN: "t1" })).status, 401);
  assert.equal((await worker.fetch(listTools("t1"), { MCP_TOKEN: "t1" })).status, 200);
});

test("a rotated secret takes effect, and a missing one closes /mcp", async () => {
  assert.equal((await worker.fetch(listTools("t1"), { MCP_TOKEN: "t2" })).status, 401);
  assert.equal((await worker.fetch(listTools("t2"), { MCP_TOKEN: "t2" })).status, 200);
  assert.equal((await worker.fetch(listTools(), {})).status, 503);
});
