import type OpenAI from "openai";
import type { VerifiedFlag } from "@oi/agent/types";
import { judgeDisputes } from "./judge.ts";

/** A hand-labelled analyst note about a disputed figure (cases/dispute-calibration.json). */
export interface CalibrationExample {
  why: string;
  figures: string[];
  fair: boolean;
  note: string;
}

/** Ask the dispute judge about every example `repeats` times; return how many verdicts there were and the ones that disagree with the label. */
export async function calibrateDisputeJudge(client: OpenAI, model: string, examples: CalibrationExample[], repeats: number) {
  const asked = Array.from({ length: repeats }, () => examples).flat();
  const verdicts = await judgeDisputes(
    client,
    model,
    asked.map((e, i) => ({
      flag: { articleId: String(i), why: e.why } as VerifiedFlag,
      figures: e.figures,
      reason: "The sources disagree and nothing settles it",
    })),
  );
  const wrong = verdicts.flatMap((v, i) => {
    const e = asked[i];
    return e && v.fair !== e.fair
      ? [`WRONG (${e.note}): expected ${e.fair ? "fair" : "unfair"}, judge said ${v.fair ? "fair" : "unfair"}: ${v.reason}`]
      : [];
  });
  return { total: verdicts.length, wrong };
}
