/**
 * Runs the briefing agent over the eval cases against the fictional fixture market and scores it.
 *
 *   npm run evals                      all cases, once each, with the model judge
 *   npm run evals -- --repeats 3       run each case 3 times (the agent is not deterministic)
 *   npm run evals -- --case quiet-name --no-judge
 *   npm run evals -- --concurrency 8           runs in flight at once (default 4)
 *
 * Exits non-zero if any run fails, so it can gate CI.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

// Set before the agent loads its config; .env cannot override them. The agent only controls the news server's
// data when it spawns that server itself (stdio): an http or hosted server could be serving live news.
process.env.NEWS_MODE = "fixtures";
process.env.MCP_TRANSPORT = "stdio";

const { values: args } = parseArgs({
  options: {
    case: { type: "string", multiple: true },
    repeats: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    "no-judge": { type: "boolean", default: false },
    model: { type: "string" },
  },
});

const { positiveInt } = await import("./cli.ts");
const repeats = positiveInt("repeats", args.repeats);
const concurrency = positiveInt("concurrency", args.concurrency);

const { generateBriefing, closeMcp } = await import("@oi/agent/briefing");
const { default: OpenAI } = await import("openai");
const { runSuite, summarise } = await import("./suite.ts");
type EvalCase = import("./score.ts").EvalCase;
type Labels = import("./score.ts").Labels;

const read = <T>(rel: string) => JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8")) as T;
const labels = read<Labels>("../cases/labels.json");
const market = read<{ articles: ({ id: string } & import("./judge.ts").JudgedArticle)[] }>("../../news-mcp/fixtures/market.json");
const articleOf = (id: string) => market.articles.find((a) => a.id === id) ?? null;
const cases = read<EvalCase[]>("../cases/cases.json").filter((c) => !args.case || args.case.includes(c.id));
if (cases.length === 0) throw new Error(`No cases match ${args.case?.join(", ")}`);

if (!process.env.OPENAI_API_KEY) {
  console.error("OPENAI_API_KEY is not set. Add it to .env at the repo root.");
  process.exit(2);
}

const judgeModel = process.env.JUDGE_MODEL || "gpt-6.2-sol";
const started = Date.now();
console.log(`${cases.length * repeats} runs, ${concurrency} at a time`);

const results = await runSuite(cases, {
  repeats,
  concurrency,
  model: args.model,
  judge: args["no-judge"] ? null : { client: new OpenAI(), model: judgeModel },
  labels,
  articleOf,
  generate: generateBriefing,
});
console.log(`\nWall time: ${((Date.now() - started) / 1000).toFixed(0)}s`);
await closeMcp();

console.log(`\n${summarise(results, !args["no-judge"]).join("\n")}`);

const dir = new URL("../results/", import.meta.url);
mkdirSync(dir, { recursive: true });
const file = new URL(`${new Date().toISOString().replace(/[:.]/g, "-")}.json`, dir);
writeFileSync(file, JSON.stringify({ model: args.model ?? process.env.OPENAI_MODEL, judgeModel, repeats, concurrency, results }, null, 2));
console.log(`\nDetails: ${file.pathname}`);
process.exit(results.every((r) => r.score?.pass) ? 0 : 1);
