import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

/** Run the evals CLI with OpenAI pointed at a closed port, so nothing here can reach the real API. */
const evals = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, ["--import", "tsx", "src/run.ts", ...args], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, OPENAI_BASE_URL: "http://127.0.0.1:9", ...env },
    encoding: "utf8",
  });

test("the evals CLI rejects case ids that don't exist", () => {
  const res = evals(["--case", "no-such-case"]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /No cases match no-such-case/);
});

test("the evals CLI needs an OpenAI key", () => {
  const res = evals(["--case", "quiet-name"], { OPENAI_API_KEY: "" });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /OPENAI_API_KEY is not set/);
});

test("the evals CLI rejects a count that would run nothing", () => {
  const res = evals(["--repeats", "0"]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /--repeats must be a positive integer, got "0"/);
});
