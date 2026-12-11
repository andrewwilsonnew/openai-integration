import assert from "node:assert/strict";
import { test } from "node:test";
import { positiveInt } from "./cli.ts";

test("counts must be positive integers, so a typo cannot silently run nothing", () => {
  assert.equal(positiveInt("repeats", "3"), 3);
  for (const bad of ["abc", "", " ", "0", "-1", "2.5", "NaN"]) {
    assert.throws(() => positiveInt("repeats", bad), /--repeats must be a positive integer/, bad);
  }
});
