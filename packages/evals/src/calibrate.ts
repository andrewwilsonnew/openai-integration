/**
 * Checks the disputed-figure judge against hand-labelled notes (cases/dispute-calibration.json) before its verdicts are trusted.
 *
 *   npm run calibrate -w @oi/evals -- --repeats 3
 *
 * Exits non-zero unless every verdict matches its label.
 */
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import OpenAI from "openai";
import type { VerifiedFlag } from "@oi/agent/types";
import { judgeDisputes } from "./judge.ts";

const envFile = new URL("../../../.env", import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { values: args } = parseArgs({ options: { repeats: { type: "string", default: "1" }, model: { type: "string" } } });
const model = args.model ?? (process.env.JUDGE_MODEL || "gpt-6.2-sol");
const examples = JSON.parse(readFileSync(new URL("../cases/dispute-calibration.json", import.meta.url), "utf8")) as {
  why: string;
  figures: string[];
  fair: boolean;
  note: string;
}[];

const items = Array.from({ length: Number(args.repeats) }, () => examples)
  .flat()
  .map((e, i) => ({ flag: { articleId: String(i), why: e.why } as VerifiedFlag, figures: e.figures, reason: "The sources disagree and nothing settles it" }));
const verdicts = await judgeDisputes(new OpenAI(), model, items);

let wrong = 0;
verdicts.forEach((v, i) => {
  const e = examples[i % examples.length];
  if (e && v.fair !== e.fair) {
    wrong++;
    console.log(`WRONG (${e.note}): expected ${e.fair ? "fair" : "unfair"}, judge said ${v.fair ? "fair" : "unfair"}: ${v.reason}`);
  }
});
console.log(`${model}: ${verdicts.length - wrong}/${verdicts.length} verdicts match the labels`);
process.exit(wrong === 0 ? 0 : 1);
