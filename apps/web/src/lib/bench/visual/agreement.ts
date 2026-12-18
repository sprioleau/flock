import { unswapVerdict } from "./parse";
import type { VisualVerdict, VisualWinner } from "./types";

/*
  Agreement between the visual judge and the owner's hand labels, and the
  position-bias numbers from running every pair in both orders.

  exact      the judge's 4-way winner equals the owner's choice.
  direction  looser: when the owner picked a side, the judge's winner or (for
             "both-bad" or "same") its lean is that side; when the owner said
             both-bad or same, the judge said the same thing.
*/

export function judgeSide(verdict: VisualVerdict): "left" | "right" | "none" {
  if (verdict.winner === "left" || verdict.winner === "right") {
    return verdict.winner;
  }
  return verdict.lean;
}

export function isExactMatch(owner: VisualWinner, verdict: VisualVerdict): boolean {
  return owner === verdict.winner;
}

export function isDirectionMatch(
  owner: VisualWinner,
  verdict: VisualVerdict,
): boolean {
  if (owner === "left" || owner === "right") return judgeSide(verdict) === owner;
  return verdict.winner === owner;
}

/*
  The coarse split: is anything here worth sending? Owner winners are weak
  evidence when the two drafts came from different briefs, so this split and
  the note topics below are the stronger signals.
*/
export function isSplitMatch(owner: VisualWinner, verdict: VisualVerdict): boolean {
  return (owner === "both-bad") === (verdict.winner === "both-bad");
}

/*
  Topics an owner note can raise, each with the words that signal it in the
  owner's note and in the judge's notes. Keyword matching is crude, so read
  the topic numbers as a rough check that the judge looks at the same things.
*/
export const NOTE_TOPICS: Record<string, RegExp> = {
  logo: /\blogos?\b/i,
  images: /\b(images?|imagery|photos?|photography|pictures?|visual(ly)?)\b/i,
  divider: /\bdividers?\b/i,
  grid: /\b(grid|columns?|rows?)\b/i,
  color: /\bcolou?rs?\b/i,
  type: /\b(type|typeface|fonts?|serif|sans|heading size|text size)\b/i,
  spacing: /\b(spacing|padding|alignment|aligned|zigzag|unbalanced|busy)\b/i,
  shape: /\b(shapes?|masks?|arch(es)?|circles?|leaf|crops?)\b/i,
  overlay: /\b(faces?|overlay|over the image|text on)\b/i,
};

export function noteTopics(text: string): string[] {
  return Object.entries(NOTE_TOPICS)
    .filter(([, pattern]) => pattern.test(text))
    .map(([topic]) => topic);
}

export function verdictText(verdict: VisualVerdict): string {
  return [
    ...Object.values(verdict.criteria).map((entry) => entry.note),
    verdict.summary,
    verdict.assessments?.left ?? "",
    verdict.assessments?.right ?? "",
  ].join(" ");
}

/* The owner's note topics that the judge's notes also raise. */
export function topicCoverage(
  note: string,
  verdict: VisualVerdict,
): { topics: string[]; matched: string[] } {
  const topics = noteTopics(note);
  const judged = new Set(noteTopics(verdictText(verdict)));
  return { topics, matched: topics.filter((topic) => judged.has(topic)) };
}

export type LabeledPair = {
  pair: string;
  owner: VisualWinner;
  note?: string;
  /* Emails in the labeled order. */
  forward: VisualVerdict;
  /* Emails swapped, as returned by the model (left means the labeled right). */
  swappedRaw: VisualVerdict;
};

export type AgreementSummary = {
  pairs: number;
  exactForward: number;
  exactSwapped: number;
  directionForward: number;
  directionSwapped: number;
  /* both-bad versus has-a-winner (left, right or same), labeled order. */
  splitForward: number;
  splitSwapped: number;
  /* Owner note topics raised by the judge's notes, labeled order. */
  noteTopics: number;
  noteTopicsMatched: number;
  /* Same 4-way winner in both orders once the swap is undone. */
  orderConsistent: number;
  /* Over all 2 * pairs calls: how often each screen position won outright. */
  positionalLeftWins: number;
  positionalRightWins: number;
  rows: Array<{
    pair: string;
    owner: VisualWinner;
    forward: VisualWinner;
    forwardLean: string;
    swapped: VisualWinner;
    swappedLean: string;
    isExactForward: boolean;
    isDirectionForward: boolean;
    isConsistent: boolean;
    topics: string[];
    matchedTopics: string[];
  }>;
};

export function summarizeAgreement(pairs: LabeledPair[]): AgreementSummary {
  let positionalLeftWins = 0;
  let positionalRightWins = 0;
  const rows = pairs.map((item) => {
    const swapped = unswapVerdict(item.swappedRaw);
    for (const raw of [item.forward, item.swappedRaw]) {
      if (raw.winner === "left") positionalLeftWins += 1;
      if (raw.winner === "right") positionalRightWins += 1;
    }
    return {
      pair: item.pair,
      owner: item.owner,
      forward: item.forward.winner,
      forwardLean: item.forward.lean,
      swapped: swapped.winner,
      swappedLean: swapped.lean,
      isExactForward: isExactMatch(item.owner, item.forward),
      isExactSwapped: isExactMatch(item.owner, swapped),
      isDirectionForward: isDirectionMatch(item.owner, item.forward),
      isDirectionSwapped: isDirectionMatch(item.owner, swapped),
      isSplitForward: isSplitMatch(item.owner, item.forward),
      isSplitSwapped: isSplitMatch(item.owner, swapped),
      coverage: topicCoverage(item.note ?? "", item.forward),
      isConsistent: item.forward.winner === swapped.winner,
    };
  });
  function count(predicate: (row: (typeof rows)[number]) => boolean): number {
    return rows.filter(predicate).length;
  }
  return {
    pairs: rows.length,
    exactForward: count((row) => row.isExactForward),
    exactSwapped: count((row) => row.isExactSwapped),
    directionForward: count((row) => row.isDirectionForward),
    directionSwapped: count((row) => row.isDirectionSwapped),
    splitForward: count((row) => row.isSplitForward),
    splitSwapped: count((row) => row.isSplitSwapped),
    noteTopics: rows.reduce((sum, row) => sum + row.coverage.topics.length, 0),
    noteTopicsMatched: rows.reduce((sum, row) => sum + row.coverage.matched.length, 0),
    orderConsistent: count((row) => row.isConsistent),
    positionalLeftWins,
    positionalRightWins,
    rows: rows.map((row) => ({
      pair: row.pair,
      owner: row.owner,
      forward: row.forward,
      forwardLean: row.forwardLean,
      swapped: row.swapped,
      swappedLean: row.swappedLean,
      isExactForward: row.isExactForward,
      isDirectionForward: row.isDirectionForward,
      isConsistent: row.isConsistent,
      topics: row.coverage.topics,
      matchedTopics: row.coverage.matched,
    })),
  };
}

/*
  One pair judged in both orders. The pair's result is the shared winner, or
  "split" when the two orders disagree (a sign of position bias, so it counts
  for nobody).
*/
export type PairResult = VisualWinner | "split";

export function combineOrders(
  forward: VisualVerdict,
  swappedRaw: VisualVerdict,
): PairResult {
  const swapped = unswapVerdict(swappedRaw);
  return forward.winner === swapped.winner ? forward.winner : "split";
}

export type DraftStanding = {
  draft: string;
  wins: number;
  losses: number;
};

/*
  Ranks a brand's drafts from its pairwise results. A draft that wins is not
  necessarily good: when every pair is both-bad, `best` is null.
*/
export function rankDrafts(
  results: Array<{ left: string; right: string; result: PairResult }>,
): { standings: DraftStanding[]; best: string | null; isAllBad: boolean } {
  const byDraft = new Map<string, DraftStanding>();
  function standing(draft: string): DraftStanding {
    const existing = byDraft.get(draft);
    if (existing !== undefined) return existing;
    const created = { draft, wins: 0, losses: 0 };
    byDraft.set(draft, created);
    return created;
  }
  for (const { left, right, result } of results) {
    standing(left);
    standing(right);
    if (result === "left") {
      standing(left).wins += 1;
      standing(right).losses += 1;
    } else if (result === "right") {
      standing(right).wins += 1;
      standing(left).losses += 1;
    }
  }
  const standings = [...byDraft.values()].sort(
    (first, second) =>
      second.wins - first.wins ||
      first.losses - second.losses ||
      first.draft.localeCompare(second.draft),
  );
  const isAllBad =
    results.length > 0 && results.every(({ result }) => result === "both-bad");
  const top = standings[0];
  const isTopUnique =
    top !== undefined &&
    top.wins > 0 &&
    (standings[1] === undefined || standings[1].wins < top.wins);
  return { standings, best: isTopUnique ? top.draft : null, isAllBad };
}
