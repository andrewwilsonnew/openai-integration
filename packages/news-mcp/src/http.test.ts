import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";

test("npm run http serves the MCP server on MCP_PORT, and stops cleanly on SIGTERM", async () => {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const child = spawn(process.execPath, ["--import", "tsx", "src/http.ts"], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, MCP_PORT: String(port), NEWS_MODE: "fixtures", MCP_TOKEN: "t" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  try {
    const [line] = (await once(child.stderr, "data")) as [Buffer];
    assert.match(line.toString(), new RegExp(`localhost:${port}/mcp \\(fixtures data, bearer token required\\)`));
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    assert.deepEqual(await health.json(), { ok: true, mode: "fixtures" });
    assert.equal((await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST" })).status, 401);
  } finally {
    child.kill("SIGTERM");
  }
  const [code] = await once(child, "exit");
  assert.equal(code, 0);
});
