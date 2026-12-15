import { parseHtml } from "./html";
import { RULES } from "./rules";
import { SEVERITY_WEIGHTS, type Defect, type JudgeResult } from "./types";

export function scoreDefects(defects: readonly Defect[]): number {
  const penalty = defects.reduce(
    (total, found) => total + SEVERITY_WEIGHTS[found.severity],
    0,
  );
  return Math.max(0, 100 - penalty);
}

/*
  The rules-based quality judge. Pure: rendered email HTML in, defects and a
  0 to 100 score out.
*/
export function judgeEmailHtml(html: string): JudgeResult {
  const parsed = parseHtml(html);
  const defects = RULES.flatMap((rule) => rule.check(parsed));
  return { defects, score: scoreDefects(defects) };
}
