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

process.env.NEWS_MODE = "fixtures"; // set before the agent loads its config; .env cannot override it

const { values: args } = parseArgs({
  options: {
    case: { type: "string", multiple: true },
    repeats: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    "no-judge": { type: "boolean", default: false },
    model: { type: "string" },
  },
});

const { generateBriefing, closeMcp } = await import("@oi/agent/briefing");
const { default: OpenAI } = await import("openai");
const { judgeDisputes, judgeFlags } = await import("./judge.ts");
const { disputedFlags, scoreCase } = await import("./score.ts");
const { mapWithConcurrency } = await import("./pool.ts");
const { whatTheAgentSaw } = await import("./seen.ts");
type EvalCase = import("./score.ts").EvalCase;
type Labels = import("./score.ts").Labels;
type CaseScore = import("./score.ts").CaseScore;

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

const openai = new OpenAI();
const judgeModel = process.env.JUDGE_MODEL || "gpt-6.2-sol";
const repeats = Math.max(1, Number(args.repeats));
const results: { case: string; run: number; elapsedMs: number; toolCalls: number; score: CaseScore; holdings?: unknown; error?: string }[] = [];

type Result = (typeof results)[number];
const jobs = cases.flatMap((c) => Array.from({ length: repeats }, (_, i) => ({ c, run: i + 1 })));
const concurrency = Number(args.concurrency);
const started = Date.now();
console.log(`${jobs.length} runs, ${concurrency} at a time`);

// Lines print as runs finish, so with concurrency above 1 they arrive out of order; the results file keeps case order.
results.push(
  ...(await mapWithConcurrency(jobs, concurrency, async ({ c, run }): Promise<Result> => {
    const label = `${c.id} #${run}`;
    try {
      const res = await generateBriefing(c.tickers, { model: args.model });
      if (res.newsMode !== "fixtures") throw new Error("Evals must run against fixtures");
      const flags = res.holdings.flatMap((h) => h.flags);
      const [judgements, disputes] = args["no-judge"]
        ? [null, null]
        : await Promise.all([
            judgeFlags(openai, judgeModel, flags, articleOf, whatTheAgentSaw(res.trace)),
            judgeDisputes(openai, judgeModel, disputedFlags(res, labels)),
          ]);
      const score = scoreCase(c, res, labels, judgements, disputes);
      console.log(`${label} … ${score.pass ? "PASS" : "FAIL"} (${(res.elapsedMs / 1000).toFixed(1)}s, ${res.trace.length} tool calls)`);
      if (!score.pass) console.log(indent(JSON.stringify(failures(score), null, 2)));
      return { case: c.id, run, elapsedMs: res.elapsedMs, toolCalls: res.trace.length, score, holdings: res.holdings };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.log(`${label} … ERROR ${message}`);
      return { case: c.id, run, elapsedMs: 0, toolCalls: 0, score: null as unknown as CaseScore, error: message };
    }
  })),
);
console.log(`\nWall time: ${((Date.now() - started) / 1000).toFixed(0)}s`);
await closeMcp();

const passed = results.filter((r) => r.score?.pass).length;
const sum = (f: (s: CaseScore) => [number, number]): [number, number] =>
  results.filter((r) => r.score).reduce<[number, number]>(([a, b], r) => { const [x, y] = f(r.score); return [a + x, b + y]; }, [0, 0]);
const pct = ([a, b]: [number, number]) => (b ? `${((100 * a) / b).toFixed(0)}% (${a}/${b})` : "n/a");

console.log(`\nRuns passed:        ${passed}/${results.length}`);
console.log(`Material recall:    ${pct(sum((s) => [s.recall.hit, s.recall.of]))}`);
console.log(`Noise flags:        ${results.reduce((n, r) => n + (r.score?.noiseFlags.length ?? 0), 0)}`);
console.log(`Duplicate flags:    ${results.reduce((n, r) => n + (r.score?.duplicateFlags.length ?? 0), 0)}`);
console.log(`Impact direction:   ${pct(sum((s) => [s.impact.correct, s.impact.of]))}`);
console.log(`Citations verified: ${pct(sum((s) => [s.citations.verified, s.citations.of]))}  (too long: ${sum((s) => [s.citations.tooLong, 0])[0]}, not quoted: ${sum((s) => [s.citations.notQuoted, 0])[0]})`);
console.log(`Rule breaches:      ${results.reduce((n, r) => n + (r.score?.ruleBreaches.length ?? 0), 0)}`);
console.log(`Forbidden calls:    ${results.reduce((n, r) => n + (r.score?.forbiddenCalls.length ?? 0), 0)}`);
if (!args["no-judge"]) console.log(`Judge: grounded:    ${pct(sum((s) => [s.judge?.supported ?? 0, s.judge?.of ?? 0]))}`);

const dir = new URL("../results/", import.meta.url);
mkdirSync(dir, { recursive: true });
const file = new URL(`${new Date().toISOString().replace(/[:.]/g, "-")}.json`, dir);
writeFileSync(file, JSON.stringify({ model: args.model ?? process.env.OPENAI_MODEL, judgeModel, repeats, concurrency, results }, null, 2));
console.log(`\nDetails: ${file.pathname}`);
process.exit(passed === results.length ? 0 : 1);

function failures(s: CaseScore) {
  return Object.fromEntries(
    Object.entries({
      missed: s.recall.missed,
      noiseFlags: s.noiseFlags,
      unlabelledFlags: s.unlabelledFlags,
      duplicateFlags: s.duplicateFlags,
      wrongImpact: s.impact.wrong,
      quotesTooLong: s.citations.tooLong || [],
      misquoted: s.citations.notQuoted || [],
      ruleBreaches: s.ruleBreaches,
      forbiddenCalls: s.forbiddenCalls,
      missingTickers: s.missingTickers,
      unknownMishandled: s.unknownMishandled,
      unsupported: s.judge?.unsupported ?? [],
    }).filter(([, v]) => (Array.isArray(v) ? v.length > 0 : Boolean(v))),
  );
}

function indent(s: string) {
  return s.replace(/^/gm, "    ");
}
