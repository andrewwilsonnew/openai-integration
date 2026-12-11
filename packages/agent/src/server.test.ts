import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";

test("the API server starts on PORT, answers /api/config, and stops cleanly on SIGTERM", async () => {
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, PORT: String(port), OPENAI_MODEL: "test-model", NEWS_MODE: "fixtures", MCP_TRANSPORT: "stdio" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [line] = (await once(child.stdout, "data")) as [Buffer];
    assert.match(line.toString(), new RegExp(`API on http://localhost:${port} \\(model test-model, fixtures news, MCP over stdio\\)`));
    const res = await fetch(`http://127.0.0.1:${port}/api/config`);
    assert.deepEqual(Object.keys((await res.json()) as object), ["model", "newsMode", "mcpTransport", "hasApiKey"]);
  } finally {
    child.kill("SIGTERM");
  }
  const [code] = await once(child, "exit");
  assert.equal(code, 0);
});
