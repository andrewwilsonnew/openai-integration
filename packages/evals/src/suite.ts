import type OpenAI from "openai";
import type { generateBriefing } from "@oi/agent/briefing";
import { type JudgedArticle, judgeDisputes, judgeFlags } from "./judge.ts";
import { mapWithConcurrency } from "./pool.ts";
import { type CaseScore, type EvalCase, type Labels, disputedFlags, scoreCase } from "./score.ts";
import { whatTheAgentSaw } from "./seen.ts";

export interface RunResult {
  case: string;
  run: number;
  elapsedMs: number;
  toolCalls: number;
  /** Null when the run errored before it could be scored. */
  score: CaseScore | null;
  holdings?: unknown;
  error?: string;
}

export interface SuiteOptions {
  repeats: number;
  concurrency: number;
  model?: string;
  /** The model judge, or null to score without it (--no-judge). */
  judge: { client: OpenAI; model: string } | null;
  labels: Labels;
  articleOf: (id: string) => JudgedArticle | null;
  generate: typeof generateBriefing;
  log?: (line: string) => void;
}

/** Run every case `repeats` times, `concurrency` at a time, and score each run. Results keep case order. */
export async function runSuite(cases: EvalCase[], opts: SuiteOptions): Promise<RunResult[]> {
  const { judge, labels, articleOf, generate, log = console.log } = opts;
  const jobs = cases.flatMap((c) => Array.from({ length: opts.repeats }, (_, i) => ({ c, run: i + 1 })));
  // Lines print as runs finish, so with concurrency above 1 they arrive out of order.
  return mapWithConcurrency(jobs, opts.concurrency, async ({ c, run }): Promise<RunResult> => {
    const label = `${c.id} #${run}`;
    try {
      const res = await generate(c.tickers, { model: opts.model });
      if (res.newsMode !== "fixtures") throw new Error("Evals must run against fixtures");
      const flags = res.holdings.flatMap((h) => h.flags);
      const [judgements, disputes] = judge
        ? await Promise.all([
            judgeFlags(judge.client, judge.model, flags, articleOf, whatTheAgentSaw(res.trace)),
            judgeDisputes(judge.client, judge.model, disputedFlags(res, labels)),
          ])
        : [null, null];
      const score = scoreCase(c, res, labels, judgements, disputes);
      log(`${label} … ${score.pass ? "PASS" : "FAIL"} (${(res.elapsedMs / 1000).toFixed(1)}s, ${res.trace.length} tool calls)`);
      if (!score.pass) log(indent(JSON.stringify(failures(score), null, 2)));
      return { case: c.id, run, elapsedMs: res.elapsedMs, toolCalls: res.trace.length, score, holdings: res.holdings };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log(`${label} … ERROR ${message}`);
      return { case: c.id, run, elapsedMs: 0, toolCalls: 0, score: null, error: message };
    }
  });
}

/** The summary lines printed after a suite run. */
export function summarise(results: RunResult[], judged: boolean): string[] {
  const scores = results.flatMap((r) => (r.score ? [r.score] : []));
  const sum = (f: (s: CaseScore) => [number, number]) =>
    scores.reduce<[number, number]>(
      ([a, b], s) => {
        const [x, y] = f(s);
        return [a + x, b + y];
      },
      [0, 0],
    );
  const count = (f: (s: CaseScore) => unknown[]) => scores.reduce((n, s) => n + f(s).length, 0);
  const pct = ([a, b]: [number, number]) => (b ? `${((100 * a) / b).toFixed(0)}% (${a}/${b})` : "n/a");
  const lines = [
    `Runs passed:        ${scores.filter((s) => s.pass).length}/${results.length}`,
    `Material recall:    ${pct(sum((s) => [s.recall.hit, s.recall.of]))}`,
    `Noise flags:        ${count((s) => s.noiseFlags)}`,
    `Duplicate flags:    ${count((s) => s.duplicateFlags)}`,
    `Impact direction:   ${pct(sum((s) => [s.impact.correct, s.impact.of]))}`,
    `Citations verified: ${pct(sum((s) => [s.citations.verified, s.citations.of]))}  (too long: ${sum((s) => [s.citations.tooLong, 0])[0]}, not quoted: ${sum((s) => [s.citations.notQuoted, 0])[0]})`,
    `Rule breaches:      ${count((s) => s.ruleBreaches)}`,
    `Forbidden calls:    ${count((s) => s.forbiddenCalls)}`,
  ];
  if (judged) lines.push(`Judge: grounded:    ${pct(sum((s) => [s.judge?.supported ?? 0, s.judge?.of ?? 0]))}`);
  return lines;
}

/** Only the parts of a score that failed, for printing. */
export function failures(s: CaseScore) {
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
