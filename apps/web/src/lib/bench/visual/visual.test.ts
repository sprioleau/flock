import { describe, expect, test } from "vitest";
import {
  combineOrders,
  isDirectionMatch,
  isExactMatch,
  isSplitMatch,
  noteTopics,
  rankDrafts,
  summarizeAgreement,
  topicCoverage,
} from "./agreement";
import { compareOutcome, isFirstBatchOnLeft, tallyOutcomes } from "./compare";
import { parseVerdict, unswapVerdict } from "./parse";
import {
  assembleVisualParts,
  PROMPT_VERSIONS,
  promptInstructions,
  REFERENCE_CROPS,
  VERDICT_RESPONSE_SCHEMA,
  verdictResponseSchema,
} from "./prompt";
import { EMAIL_TILE_OPTIONS, planTiles } from "./tiling";
import {
  VISUAL_CRITERIA,
  type ImageTile,
  type VisualLean,
  type VisualVerdict,
  type VisualWinner,
} from "./types";

function verdict(
  winner: VisualWinner,
  options: { lean?: VisualLean; better?: "left" | "right" | "same" } = {},
): VisualVerdict {
  const { lean = "none", better = "same" } = options;
  return {
    winner,
    lean,
    confidence: 0.8,
    criteria: Object.fromEntries(
      VISUAL_CRITERIA.map((key) => [key, { better, note: `${key} note` }]),
    ) as VisualVerdict["criteria"],
    summary: "summary",
  };
}

function answer(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    winner: "left",
    lean: "left",
    confidence: 0.7,
    criteria: Object.fromEntries(
      VISUAL_CRITERIA.map((key) => [key, { better: "right", note: " seen " }]),
    ),
    summary: " Left wins. ",
    ...overrides,
  });
}

function tile(id: string): ImageTile {
  return { base64: id, width: 700, height: 900 };
}

describe("planTiles", () => {
  test("keeps a short email as one tile and never upscales", () => {
    expect(planTiles({ width: 700, height: 900 }, EMAIL_TILE_OPTIONS)).toEqual({
      width: 700,
      height: 900,
      tiles: [{ top: 0, height: 900 }],
    });
    expect(planTiles({ width: 500, height: 600 }, EMAIL_TILE_OPTIONS).width).toBe(500);
  });

  test("downscales a wide capture to the target width keeping the aspect ratio", () => {
    const plan = planTiles({ width: 1400, height: 1800 }, EMAIL_TILE_OPTIONS);
    expect(plan.width).toBe(700);
    expect(plan.height).toBe(900);
    expect(plan.tiles).toHaveLength(1);
  });

  test("splits a very tall email into equal overlapping tiles that cover it exactly", () => {
    const plan = planTiles({ width: 700, height: 2600 }, EMAIL_TILE_OPTIONS);
    expect(plan.tiles).toHaveLength(2);
    const [first, second] = plan.tiles;
    expect(first.top).toBe(0);
    expect(first.height).toBe(second.height);
    expect(first.height).toBeLessThanOrEqual(EMAIL_TILE_OPTIONS.maxTileHeight);
    expect(second.top + second.height).toBe(plan.height);
    expect(first.top + first.height - second.top).toBeGreaterThanOrEqual(
      EMAIL_TILE_OPTIONS.overlap,
    );
  });

  test("uses three tiles when two would exceed the tile height", () => {
    const plan = planTiles({ width: 700, height: 4000 }, EMAIL_TILE_OPTIONS);
    expect(plan.tiles).toHaveLength(3);
    expect(plan.tiles.every((item) => item.height <= EMAIL_TILE_OPTIONS.maxTileHeight)).toBe(true);
    expect(plan.tiles.at(-1)!.top + plan.tiles.at(-1)!.height).toBe(4000);
  });

  test("rejects an empty image", () => {
    expect(() => planTiles({ width: 0, height: 900 }, EMAIL_TILE_OPTIONS)).toThrow();
  });
});

describe("assembleVisualParts", () => {
  test("puts instructions, labeled references, then LEFT and RIGHT in order", () => {
    const parts = assembleVisualParts({
      version: "v1",
      references: [tile("ref1"), tile("ref2")],
      left: [tile("left")],
      right: [tile("right")],
    });
    const texts = parts.map((part) => ("text" in part ? part.text : `[${part.inlineData.data}]`));
    expect(texts[0]).toBe(promptInstructions("v1"));
    expect(texts.slice(1)).toEqual([
      expect.stringMatching(/^Reference 1 of 2/),
      "[ref1]",
      expect.stringMatching(/^Reference 2 of 2/),
      "[ref2]",
      "LEFT email:",
      "[left]",
      "RIGHT email:",
      "[right]",
      expect.stringContaining("Compare LEFT and RIGHT"),
    ]);
  });

  test("numbers the parts of a tiled email", () => {
    const parts = assembleVisualParts({
      version: "v1",
      references: [],
      left: [tile("top"), tile("bottom")],
      right: [tile("right")],
    });
    const texts = parts.filter((part) => "text" in part).map((part) => ("text" in part ? part.text : ""));
    expect(texts).toContain("LEFT email, part 1 of 2:");
    expect(texts).toContain("LEFT email, part 2 of 2:");
  });

  test("every prompt version names every criterion and the four outcomes", () => {
    for (const version of Object.keys(PROMPT_VERSIONS)) {
      const instructions = promptInstructions(version);
      for (const key of VISUAL_CRITERIA) expect(instructions).toContain(key);
      for (const outcome of ['"left"', '"right"', '"same"', '"both-bad"']) {
        expect(instructions).toContain(outcome);
      }
    }
  });

  test("an unknown prompt version fails loudly", () => {
    expect(() => promptInstructions("v0")).toThrow(/Unknown prompt version/);
  });

  test("the response schema requires every criterion and a small fixed reference set", () => {
    expect(VERDICT_RESPONSE_SCHEMA.properties.criteria.required).toEqual([...VISUAL_CRITERIA]);
    expect(REFERENCE_CROPS.length).toBeGreaterThanOrEqual(3);
    expect(REFERENCE_CROPS.length).toBeLessThanOrEqual(5);
  });
});

describe("parseVerdict", () => {
  test("reads a clean answer and trims notes", () => {
    const parsed = parseVerdict(answer());
    expect(parsed.winner).toBe("left");
    expect(parsed.criteria.color).toEqual({ better: "right", note: "seen" });
    expect(parsed.summary).toBe("Left wins.");
  });

  test("tolerates a fenced block, spaced or cased words and a 0 to 100 confidence", () => {
    const parsed = parseVerdict(
      `Here you go:\n\`\`\`json\n${answer({ winner: "Both Bad", lean: "RIGHT", confidence: 85 })}\n\`\`\``,
    );
    expect(parsed.winner).toBe("both-bad");
    expect(parsed.lean).toBe("right");
    expect(parsed.confidence).toBeCloseTo(0.85);
  });

  test("fills a missing lean from a clear winner", () => {
    expect(parseVerdict(answer({ winner: "right", lean: "" })).lean).toBe("right");
  });

  test("rejects an unknown winner, a missing criterion and a non-JSON answer", () => {
    expect(() => parseVerdict(answer({ winner: "tie" }))).toThrow(/winner/);
    expect(() => parseVerdict(answer({ criteria: {} }))).toThrow(/criterion/);
    expect(() => parseVerdict("I prefer the left one.")).toThrow(/no JSON/);
    expect(() => parseVerdict(answer({ confidence: "high" }))).toThrow(/confidence/);
  });

  test("unswapVerdict mirrors sides but keeps same and both-bad", () => {
    const mirrored = unswapVerdict(verdict("left", { lean: "left", better: "right" }));
    expect(mirrored.winner).toBe("right");
    expect(mirrored.lean).toBe("right");
    expect(mirrored.criteria.hierarchy.better).toBe("left");
    expect(unswapVerdict(verdict("both-bad", { lean: "none", better: "same" })).winner).toBe("both-bad");
  });
});

describe("agreement", () => {
  test("exact needs the 4-way choice; direction accepts a lean toward the owner's side", () => {
    expect(isExactMatch("left", verdict("left"))).toBe(true);
    expect(isExactMatch("left", verdict("both-bad", { lean: "left" }))).toBe(false);
    expect(isDirectionMatch("left", verdict("both-bad", { lean: "left" }))).toBe(true);
    expect(isDirectionMatch("left", verdict("both-bad", { lean: "right" }))).toBe(false);
    expect(isDirectionMatch("both-bad", verdict("left", { lean: "left" }))).toBe(false);
    expect(isDirectionMatch("both-bad", verdict("both-bad", { lean: "right" }))).toBe(true);
  });

  test("summarizes both orders and counts wins by screen position", () => {
    const summary = summarizeAgreement([
      /* Consistent: the judge picks the labeled left in both orders. */
      { pair: "a", owner: "left", forward: verdict("left", { lean: "left" }), swappedRaw: verdict("right", { lean: "right" }) },
      /* Position bias: screen-left wins both times, so the orders disagree. */
      { pair: "b", owner: "right", forward: verdict("left", { lean: "left" }), swappedRaw: verdict("left", { lean: "left" }) },
      { pair: "c", owner: "both-bad", forward: verdict("both-bad", { lean: "left" }), swappedRaw: verdict("both-bad", { lean: "right" }) },
    ]);
    expect(summary.pairs).toBe(3);
    expect(summary.exactForward).toBe(2);
    expect(summary.exactSwapped).toBe(3);
    expect(summary.directionForward).toBe(2);
    expect(summary.orderConsistent).toBe(2);
    expect(summary.positionalLeftWins).toBe(3);
    expect(summary.positionalRightWins).toBe(1);
  });

  test("combineOrders keeps an agreed winner and marks disagreement as split", () => {
    expect(combineOrders(verdict("left"), verdict("right"))).toBe("left");
    expect(combineOrders(verdict("left"), verdict("left"))).toBe("split");
    expect(combineOrders(verdict("both-bad"), verdict("both-bad"))).toBe("both-bad");
  });

  test("rankDrafts names a unique leader and reports all-bad brands without a best", () => {
    const ranked = rankDrafts([
      { left: "A", right: "B", result: "right" },
      { left: "B", right: "C", result: "left" },
      { left: "A", right: "C", result: "split" },
    ]);
    expect(ranked.best).toBe("B");
    expect(ranked.standings[0]).toEqual({ draft: "B", wins: 2, losses: 0 });

    const allBad = rankDrafts([
      { left: "A", right: "B", result: "both-bad" },
      { left: "B", right: "C", result: "both-bad" },
    ]);
    expect(allBad.isAllBad).toBe(true);
    expect(allBad.best).toBeNull();

    const cycle = rankDrafts([
      { left: "A", right: "B", result: "left" },
      { left: "B", right: "C", result: "left" },
      { left: "A", right: "C", result: "right" },
    ]);
    expect(cycle.best).toBeNull();
  });
});

describe("split and note topics", () => {
  test("the split only asks whether anything is worth sending", () => {
    expect(isSplitMatch("both-bad", verdict("both-bad", { lean: "left" }))).toBe(true);
    expect(isSplitMatch("left", verdict("right"))).toBe(true);
    expect(isSplitMatch("same", verdict("left"))).toBe(true);
    expect(isSplitMatch("left", verdict("both-bad"))).toBe(false);
  });

  test("reads the topics an owner note raises", () => {
    expect(noteTopics("Left slightly better; no logos, uneven grid, dull type, little color.")).toEqual(
      ["logo", "grid", "color", "type"],
    );
    expect(noteTopics("Leaf crop overused.")).toEqual(["shape"]);
    expect(noteTopics("")).toEqual([]);
  });

  test("counts the owner's topics that the judge's notes also raise", () => {
    const judged = verdict("both-bad", { lean: "left" });
    judged.criteria.brandPresence.note = "Grey placeholder instead of a logo.";
    judged.criteria.imageUse.note = "Neither uses a photo.";
    const coverage = topicCoverage("We need images and logos; the divider is muted.", judged);
    expect(coverage.topics).toEqual(["logo", "images", "divider"]);
    expect(coverage.matched).toEqual(["logo", "images"]);
  });

  test("the summary carries split and topic totals", () => {
    const judged = verdict("both-bad", { lean: "left" });
    judged.summary = "No photos and no logo.";
    const summary = summarizeAgreement([
      { pair: "a", owner: "both-bad", note: "Need images and a logo.", forward: judged, swappedRaw: judged },
      { pair: "b", owner: "left", note: "", forward: verdict("both-bad"), swappedRaw: verdict("both-bad") },
    ]);
    expect(summary.splitForward).toBe(1);
    expect(summary.noteTopics).toBe(2);
    expect(summary.noteTopicsMatched).toBe(2);
  });
});

describe("same-content compare", () => {
  test("sides are stable per draft and mixed across drafts", () => {
    const drafts = ["allbirds-A", "allbirds-B", "fellow-C", "graza-A", "sea-wolf-B", "starbucks-C"];
    expect(drafts.map(isFirstBatchOnLeft)).toEqual(drafts.map(isFirstBatchOnLeft));
    const sides = new Set(drafts.map(isFirstBatchOnLeft));
    expect(sides.size).toBe(2);
  });

  test("maps a screen-side winner back to the batch", () => {
    expect(compareOutcome(verdict("left"), true)).toBe("first");
    expect(compareOutcome(verdict("left"), false)).toBe("second");
    expect(compareOutcome(verdict("right"), false)).toBe("first");
    expect(compareOutcome(verdict("both-bad"), true)).toBe("both-bad");
    expect(tallyOutcomes(["first", "first", "same"])).toEqual({ first: 2, second: 0, same: 1, "both-bad": 0 });
  });
});

describe("standalone assessments (v2 on)", () => {
  test("v2 asks for each email's assessment before the criteria and the winner", () => {
    const schema = verdictResponseSchema("v2");
    expect(schema.propertyOrdering.slice(0, 2)).toEqual(["leftAssessment", "rightAssessment"]);
    expect(schema.required).toContain("leftAssessment");
    expect(verdictResponseSchema("v1")).toBe(VERDICT_RESPONSE_SCHEMA);
  });

  test("parses assessments and swaps them back with the sides", () => {
    const parsed = parseVerdict(answer({ leftAssessment: " text only ", rightAssessment: "photo hero" }));
    expect(parsed.assessments).toEqual({ left: "text only", right: "photo hero" });
    expect(unswapVerdict(parsed).assessments).toEqual({ left: "photo hero", right: "text only" });
    expect(parseVerdict(answer()).assessments).toBeUndefined();
  });
});
