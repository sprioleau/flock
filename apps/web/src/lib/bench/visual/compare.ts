import { createHash } from "node:crypto";
import type { VisualVerdict } from "./types";

/*
  Same-content comparison: one draft (same slug and letter) rendered by two
  batches, so the brief is identical and only the generator changed. Which
  batch goes on the left is decided by a hash of the draft name: it looks
  random across drafts, so position bias spreads over both batches, yet it is
  stable, so a rerun hits the cache.
*/

export function isFirstBatchOnLeft(draft: string): boolean {
  const byte = createHash("sha256").update(draft).digest()[0];
  return byte % 2 === 0;
}

export type CompareOutcome = "first" | "second" | "same" | "both-bad";

export function compareOutcome(
  verdict: VisualVerdict,
  isFirstOnLeft: boolean,
): CompareOutcome {
  if (verdict.winner === "same" || verdict.winner === "both-bad") {
    return verdict.winner;
  }
  const isLeftWinner = verdict.winner === "left";
  return isLeftWinner === isFirstOnLeft ? "first" : "second";
}

export function tallyOutcomes(
  outcomes: CompareOutcome[],
): Record<CompareOutcome, number> {
  const tally: Record<CompareOutcome, number> = {
    first: 0,
    second: 0,
    same: 0,
    "both-bad": 0,
  };
  for (const outcome of outcomes) tally[outcome] += 1;
  return tally;
}
