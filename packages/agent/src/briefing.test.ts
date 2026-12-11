import assert from "node:assert/strict";
import { test } from "node:test";
import { evidenceInText } from "./briefing.ts";

const body = "The company said the affected customers accounted for about 18% of revenue in the last fiscal year.";

test("evidence must be quoted from the article", () => {
  assert.ok(evidenceInText("accounted for about 18% of revenue", body));
  assert.ok(evidenceInText("“Accounted  for about 18% of revenue.”", body), "case, whitespace and curly quotes are ignored");
  assert.ok(!evidenceInText("accounted for roughly 18% of revenue", body), "paraphrase fails");
  assert.ok(!evidenceInText("18%", body), "fragments too short to be meaningful fail");
});
