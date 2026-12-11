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
import { type CalibrationExample, calibrateDisputeJudge } from "./calibration.ts";
import { positiveInt } from "./cli.ts";

const envFile = new URL("../../../.env", import.meta.url);
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { values: args } = parseArgs({ options: { repeats: { type: "string", default: "1" }, model: { type: "string" } } });
const model = args.model ?? (process.env.JUDGE_MODEL || "gpt-6.2-sol");
const examples = JSON.parse(readFileSync(new URL("../cases/dispute-calibration.json", import.meta.url), "utf8")) as CalibrationExample[];

const { total, wrong } = await calibrateDisputeJudge(new OpenAI(), model, examples, positiveInt("repeats", args.repeats));
for (const line of wrong) console.log(line);
console.log(`${model}: ${total - wrong.length}/${total} verdicts match the labels`);
process.exit(wrong.length === 0 ? 0 : 1);
