/*
  The quality judge's vocabulary. The judge reads rendered email HTML only, so
  nothing here knows about the document format.
*/

export type Severity = "blocker" | "major" | "minor";

export interface Defect {
  rule: string;
  severity: Severity;
  message: string;
  /*
    A short snippet of the offending markup (or the element path when there is
    no single element, such as a missing preheader).
  */
  locator: string;
}

export interface JudgeResult {
  defects: Defect[];
  /*
    100 minus the weighted defects, floored at 0.
  */
  score: number;
  /*
    The hard gate, distinct from the score: false when any blocker is present
    or the score is under QUALITY_BAR.minScore.
  */
  meetsBar: boolean;
}

export const SEVERITY_WEIGHTS: Readonly<Record<Severity, number>> = {
  blocker: 25,
  major: 10,
  minor: 3,
};
