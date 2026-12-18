import type { AgreementSummary, DraftStanding, PairResult } from "./agreement";
import type { VisualVerdict } from "./types";

/* Markdown for the two bench:visual reports. */

function percent(part: number, whole: number): string {
  return whole === 0 ? "n/a" : `${part}/${whole} (${Math.round((part / whole) * 100)}%)`;
}

export function formatAgreement(title: string, summary: AgreementSummary): string {
  const lines = [
    `## ${title}`,
    "",
    `- Exact (4-way), labeled order: ${percent(summary.exactForward, summary.pairs)}`,
    `- Exact (4-way), swapped order: ${percent(summary.exactSwapped, summary.pairs)}`,
    `- Direction, labeled order: ${percent(summary.directionForward, summary.pairs)}`,
    `- Direction, swapped order: ${percent(summary.directionSwapped, summary.pairs)}`,
    `- Both-bad vs has-a-winner, labeled order: ${percent(summary.splitForward, summary.pairs)}`,
    `- Both-bad vs has-a-winner, swapped order: ${percent(summary.splitSwapped, summary.pairs)}`,
    `- Owner note topics the judge also raised: ${percent(summary.noteTopicsMatched, summary.noteTopics)}`,
    `- Same winner in both orders: ${percent(summary.orderConsistent, summary.pairs)}`,
    `- Outright wins by screen position over ${summary.pairs * 2} calls: left ${summary.positionalLeftWins}, right ${summary.positionalRightWins}`,
    "",
    "| Pair | Owner | Judge | Lean | Swapped | Lean | Exact | Direction | Note topics matched |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...summary.rows.map(
      (row) =>
        `| ${row.pair} | ${row.owner} | ${row.forward} | ${row.forwardLean} | ${row.swapped} | ${row.swappedLean} | ${row.isExactForward ? "yes" : "no"} | ${row.isDirectionForward ? "yes" : "no"} | ${row.topics.length === 0 ? "" : `${row.matchedTopics.length}/${row.topics.length}: ${row.topics.map((topic) => (row.matchedTopics.includes(topic) ? topic : `~~${topic}~~`)).join(", ")}`} |`,
    ),
  ];
  return `${lines.join("\n")}\n`;
}

export type BatchBrandResult = {
  slug: string;
  pairs: Array<{
    left: string;
    right: string;
    forward: VisualVerdict;
    swapped: VisualVerdict;
    result: PairResult;
  }>;
  standings: DraftStanding[];
  best: string | null;
  isAllBad: boolean;
};

function describeResult({
  left,
  right,
  result,
}: {
  left: string;
  right: string;
  result: PairResult;
}): string {
  if (result === "left") return left;
  if (result === "right") return right;
  return result;
}

export function formatBatch(version: string, brands: BatchBrandResult[]): string {
  const lines = [
    `# Batch visual judge (prompt ${version})`,
    "",
    "Each pair is judged in both orders; a pair whose two orders disagree is `split`. Winner columns name the draft letter.",
    "",
    "| Brand | AB | BC | AC | Standings (wins-losses) | Best |",
    "| --- | --- | --- | --- | --- | --- |",
    ...brands.map((brand) => {
      function cell(left: string, right: string): string {
        const pair = brand.pairs.find(
          (item) => item.left === left && item.right === right,
        );
        return pair === undefined ? "" : describeResult(pair);
      }
      const standings = brand.standings
        .map((standing) => `${standing.draft} ${standing.wins}-${standing.losses}`)
        .join(", ");
      const best = brand.isAllBad ? "none (all both-bad)" : (brand.best ?? "no clear winner");
      return `| ${brand.slug} | ${cell("A", "B")} | ${cell("B", "C")} | ${cell("A", "C")} | ${standings} | ${best} |`;
    }),
    "",
    "## Notes",
    "",
    ...brands.flatMap((brand) =>
      brand.pairs.map(
        (pair) =>
          `- ${brand.slug} ${pair.left}${pair.right}: ${describeResult(pair)}. ${pair.forward.summary}`,
      ),
    ),
  ];
  return `${lines.join("\n")}\n`;
}
