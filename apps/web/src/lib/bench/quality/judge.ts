import { parseHtml, type ImageFacts } from "./html";
import { RULES } from "./rules";
import { SEVERITY_WEIGHTS, type Defect, type JudgeResult } from "./types";

/*
  The bar an email has to clear to be worth sending. Calibrated against the
  owner's hand labels (see bench/README.md): a bad email can have a high score
  because the score is a sum of independent deductions, so the gate also
  refuses any blocker.
*/
export const QUALITY_BAR = { minScore: 80 } as const;

export function meetsQualityBar(
  defects: readonly Defect[],
  score: number,
): boolean {
  return (
    score >= QUALITY_BAR.minScore &&
    !defects.some((found) => found.severity === "blocker")
  );
}

export function scoreDefects(defects: readonly Defect[]): number {
  const penalty = defects.reduce(
    (total, found) => total + SEVERITY_WEIGHTS[found.severity],
    0,
  );
  return Math.max(0, 100 - penalty);
}

/*
  The rules-based quality judge. Pure: rendered email HTML in, defects and a
  0 to 100 score out. Pixel facts about the pictures are optional.
*/
export function judgeEmailHtml(
  html: string,
  facts?: ImageFacts,
): JudgeResult {
  const parsed = parseHtml(html, facts);
  const defects = RULES.flatMap((rule) => rule.check(parsed));
  const score = scoreDefects(defects);
  return { defects, score, meetsBar: meetsQualityBar(defects, score) };
}
