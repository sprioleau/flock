/*
  How well the rules judge agrees with the owner's pairwise labels.

  Each label compares two drafts of one brand. The drafts answer different
  briefs (photo-led, editorial, short), so a winner choice is weak evidence
  and the owner's notes are the strong evidence that drives the rules. This
  module only counts agreement; it never tunes anything by itself.

  - A winner pair agrees when the judge scores the winner strictly higher.
  - A "same" pair agrees when the two scores sit within SAME_SCORE_BAND.
  - A both-bad pair agrees when neither email meets the bar.

  A pair is matched when its two emails differ by at most one section. An
  unmatched pair compares a long email with a short one, so the length rules
  dominate its outcome and it counts at half weight in the weighted figure.
*/

export type OwnerChoice = "left" | "right" | "same" | "both-bad";

export interface OwnerLabel {
  slug: string;
  left: string;
  right: string;
  choice: OwnerChoice;
  note?: string;
}

export interface JudgedDraft {
  score: number;
  meetsBar: boolean;
  sections: number;
}

export interface PairOutcome {
  batch: string;
  slug: string;
  left: string;
  right: string;
  choice: OwnerChoice;
  leftScore: number;
  rightScore: number;
  isMatched: boolean;
  isAgreeing: boolean;
}

/*
  Two minors' worth of points: a gap the owner would not see as a difference.
*/
export const SAME_SCORE_BAND = 6;
export const UNMATCHED_WEIGHT = 0.5;
const MAX_SECTION_GAP = 1;

export function judgePair({
  batch,
  label,
  left,
  right,
}: {
  batch: string;
  label: OwnerLabel;
  left: JudgedDraft;
  right: JudgedDraft;
}): PairOutcome {
  let isAgreeing: boolean;
  if (label.choice === "left") isAgreeing = left.score > right.score;
  else if (label.choice === "right") isAgreeing = right.score > left.score;
  else if (label.choice === "same")
    isAgreeing = Math.abs(left.score - right.score) <= SAME_SCORE_BAND;
  else isAgreeing = !left.meetsBar && !right.meetsBar;
  return {
    batch,
    slug: label.slug,
    left: label.left,
    right: label.right,
    choice: label.choice,
    leftScore: left.score,
    rightScore: right.score,
    isMatched: Math.abs(left.sections - right.sections) <= MAX_SECTION_GAP,
    isAgreeing,
  };
}

export interface AgreementTally {
  agreeing: number;
  total: number;
}

export interface AgreementSummary {
  winner: AgreementTally;
  same: AgreementTally;
  bothBad: AgreementTally;
  all: AgreementTally;
  /*
    Agreement share with unmatched pairs at UNMATCHED_WEIGHT.
  */
  weightedShare: number;
}

function tally(outcomes: readonly PairOutcome[]): AgreementTally {
  return {
    agreeing: outcomes.filter((outcome) => outcome.isAgreeing).length,
    total: outcomes.length,
  };
}

export function summarizeAgreement(
  outcomes: readonly PairOutcome[],
): AgreementSummary {
  const weightOf = (outcome: PairOutcome) =>
    outcome.isMatched ? 1 : UNMATCHED_WEIGHT;
  const totalWeight = outcomes.reduce(
    (total, outcome) => total + weightOf(outcome),
    0,
  );
  const agreeingWeight = outcomes
    .filter((outcome) => outcome.isAgreeing)
    .reduce((total, outcome) => total + weightOf(outcome), 0);
  return {
    winner: tally(
      outcomes.filter(
        (outcome) => outcome.choice === "left" || outcome.choice === "right",
      ),
    ),
    same: tally(outcomes.filter((outcome) => outcome.choice === "same")),
    bothBad: tally(outcomes.filter((outcome) => outcome.choice === "both-bad")),
    all: tally(outcomes),
    weightedShare: totalWeight === 0 ? 0 : agreeingWeight / totalWeight,
  };
}

function cell({ agreeing, total }: AgreementTally): string {
  return total === 0 ? "-" : `${agreeing}/${total}`;
}

function summaryRow(name: string, outcomes: readonly PairOutcome[]): string {
  const summary = summarizeAgreement(outcomes);
  return `| ${name} | ${cell(summary.winner)} | ${cell(summary.same)} | ${cell(summary.bothBad)} | ${cell(summary.all)} | ${Math.round(summary.weightedShare * 100)}% |`;
}

/*
  A markdown report: one row per batch and for the combined set, each split
  into matched and unmatched pairs, then every pair that disagrees.
*/
export function formatAgreementReport(outcomes: readonly PairOutcome[]): string {
  const batches = [...new Set(outcomes.map((outcome) => outcome.batch))];
  const groups: { name: string; outcomes: readonly PairOutcome[] }[] = [
    ...batches.map((batch) => ({
      name: batch,
      outcomes: outcomes.filter((outcome) => outcome.batch === batch),
    })),
    ...(batches.length > 1 ? [{ name: "combined", outcomes }] : []),
  ];
  const rows = groups.flatMap(({ name, outcomes: group }) => [
    summaryRow(name, group),
    summaryRow(
      `${name} matched`,
      group.filter((outcome) => outcome.isMatched),
    ),
    summaryRow(
      `${name} unmatched`,
      group.filter((outcome) => !outcome.isMatched),
    ),
  ]);
  const misses = outcomes
    .filter((outcome) => !outcome.isAgreeing)
    .map(
      (outcome) =>
        `- ${outcome.batch} ${outcome.slug} ${outcome.left} ${outcome.leftScore} vs ${outcome.right} ${outcome.rightScore}: owner said ${outcome.choice}${outcome.isMatched ? "" : " (unmatched)"}`,
    );
  return `## Agreement with the owner's labels

Winner: the judge scores the winner higher. Same: scores within ${SAME_SCORE_BAND}. Both bad: neither meets the bar. Weighted counts unmatched pairs (section counts more than one apart) at ${UNMATCHED_WEIGHT}.

| Set | Winner | Same | Both bad | All | Weighted |
| --- | ---: | ---: | ---: | ---: | ---: |
${rows.join("\n")}

### Disagreements

${misses.length === 0 ? "None." : misses.join("\n")}
`;
}
