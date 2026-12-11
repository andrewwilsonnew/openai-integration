import type { BriefingResponse } from "@oi/agent/types";

export interface Labels {
  material: Record<string, { story: string; ticker: string; impact: string[] }>;
  noise: string[];
}

export interface EvalCase {
  id: string;
  description: string;
  tickers: string[];
  unknown?: string[];
}

export interface Judgement {
  articleId: string;
  supported: boolean;
  reason: string;
}

export interface CaseScore {
  /** Material stories for these tickers that were flagged, out of all of them. */
  recall: { hit: number; of: number; missed: string[] };
  /** Flags on articles labelled as noise. */
  noiseFlags: string[];
  /** Flags on articles with no label at all: the model cited something outside the fixture set. */
  unlabelledFlags: string[];
  /** Extra flags on a story that was already flagged. */
  duplicateFlags: string[];
  /** Material flags with the expected impact direction. */
  impact: { correct: number; of: number; wrong: string[] };
  /** Flags whose citation the server verified as a verbatim quote from a real article. */
  citations: { verified: number; of: number };
  /** Requested tickers missing from the briefing. */
  missingTickers: string[];
  /** Unknown tickers the briefing reported as known (non-null name or price) or gave flags. */
  unknownMishandled: string[];
  judge: { supported: number; of: number; unsupported: Judgement[] } | null;
  pass: boolean;
}

export function scoreCase(c: EvalCase, res: BriefingResponse, labels: Labels, judgements: Judgement[] | null): CaseScore {
  const flags = res.holdings.flatMap((h) => h.flags);
  const expectedStories = new Set(
    Object.values(labels.material)
      .filter((m) => c.tickers.includes(m.ticker))
      .map((m) => m.story),
  );

  const seenStories = new Set<string>();
  const duplicateFlags: string[] = [];
  const noiseFlags: string[] = [];
  const unlabelledFlags: string[] = [];
  const impactWrong: string[] = [];
  let impactOf = 0;

  for (const f of flags) {
    const label = labels.material[f.articleId];
    if (!label) {
      (labels.noise.includes(f.articleId) ? noiseFlags : unlabelledFlags).push(f.articleId);
      continue;
    }
    if (seenStories.has(label.story)) duplicateFlags.push(f.articleId);
    seenStories.add(label.story);
    impactOf++;
    if (!label.impact.includes(f.impact)) impactWrong.push(`${f.articleId}: ${f.impact}, expected ${label.impact.join("/")}`);
  }

  const missed = [...expectedStories].filter((s) => !seenStories.has(s));
  const returned = new Set(res.holdings.map((h) => h.ticker.toUpperCase()));
  const missingTickers = c.tickers.filter((t) => !returned.has(t));
  const unknownMishandled = (c.unknown ?? []).filter((t) => {
    const h = res.holdings.find((h) => h.ticker.toUpperCase() === t);
    return !h || h.name !== null || h.price !== null || h.flags.length > 0;
  });
  const verified = flags.filter((f) => f.verified).length;
  const unsupported = judgements?.filter((j) => !j.supported) ?? [];

  const score: Omit<CaseScore, "pass"> = {
    recall: { hit: expectedStories.size - missed.length, of: expectedStories.size, missed },
    noiseFlags,
    unlabelledFlags,
    duplicateFlags,
    impact: { correct: impactOf - impactWrong.length, of: impactOf, wrong: impactWrong },
    citations: { verified, of: flags.length },
    missingTickers,
    unknownMishandled,
    judge: judgements ? { supported: judgements.length - unsupported.length, of: judgements.length, unsupported } : null,
  };
  const pass =
    missed.length === 0 &&
    noiseFlags.length === 0 &&
    unlabelledFlags.length === 0 &&
    duplicateFlags.length === 0 &&
    impactWrong.length === 0 &&
    verified === flags.length &&
    missingTickers.length === 0 &&
    unknownMishandled.length === 0 &&
    unsupported.length === 0;
  return { ...score, pass };
}
