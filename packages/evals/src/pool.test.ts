import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { mapWithConcurrency } from "./pool.ts";

test("never runs more than the limit at once, and keeps input order", async () => {
  let inFlight = 0;
  let peak = 0;
  const delays = [30, 5, 20, 1, 15, 10, 2];
  const out = await mapWithConcurrency(delays, 3, async (ms, i) => {
    peak = Math.max(peak, ++inFlight);
    await sleep(ms);
    inFlight--;
    return i;
  });
  assert.equal(peak, 3);
  assert.deepEqual(out, [0, 1, 2, 3, 4, 5, 6]);
});

test("a limit above the item count, an empty list, and a bad limit", async () => {
  assert.deepEqual(await mapWithConcurrency([1, 2], 10, async (x) => x * 2), [2, 4]);
  assert.deepEqual(await mapWithConcurrency([], 4, async (x) => x), []);
  await assert.rejects(
    mapWithConcurrency([1], 0, async (x) => x),
    /positive integer/,
  );
});
