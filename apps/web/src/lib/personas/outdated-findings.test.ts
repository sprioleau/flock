import { describe, expect, it, vi } from "vitest";
import type { EmailDocument } from "@flock/email-sdk";
import { serializeBlock } from "@/lib/suggestions/serialize-block";
import {
  findStaleFindingIds,
  persistOutdatedFindings,
  selectOutdatedFindingIds,
} from "./outdated-findings";

/*
  The demo bug: Tone Police's rewrite of the promo paragraph also fixed the
  sale dates Date Checker had flagged in that same paragraph. Date Checker's
  finding must read as outdated, not vanish and not stay pending.
*/

const promoBefore = { type: "text", id: "txt_promo", text: "Sale ends Friday March 3 ... March 5" };
const promoAfter = { type: "text", id: "txt_promo", text: "The sale ends Monday March 3 ..." };
const heading = { type: "text", id: "txt_head", text: "Your next email" };

function docWith(...blocks: Record<string, unknown>[]): EmailDocument {
  return Object.fromEntries(blocks.map((block) => [block.id, block])) as unknown as EmailDocument;
}

const snapshot = (block: Record<string, unknown>): string =>
  serializeBlock(block as never) as string;

const ROWS: { findingId: string; patternKey: string; targetSnapshots: Record<string, string> }[] = [
  { findingId: "f_tone", patternKey: "persona:tone|txt_promo", targetSnapshots: { txt_promo: snapshot(promoBefore) } },
  { findingId: "f_date", patternKey: "persona:date|txt_promo", targetSnapshots: { txt_promo: snapshot(promoBefore) } },
  { findingId: "f_head", patternKey: "persona:qa|txt_head", targetSnapshots: { txt_head: snapshot(heading) } },
];

describe("findStaleFindingIds", () => {
  it("finds every finding whose snapshotted block changed, except the one being applied", () => {
    const stale = findStaleFindingIds({
      rows: ROWS,
      doc: docWith(promoAfter, heading),
      excludedIds: (findingId) => findingId === "f_tone",
    });
    expect(stale).toEqual(["f_date"]);
  });

  it("treats a deleted block as stale and an untouched one as fresh", () => {
    expect(findStaleFindingIds({ rows: ROWS, doc: docWith(promoBefore), excludedIds: () => false })).toEqual([
      "f_head",
    ]);
  });
});

describe("selectOutdatedFindingIds", () => {
  it("publishes stale open findings, but not ones applied or dismissed here", () => {
    expect(
      selectOutdatedFindingIds({
        rows: ROWS,
        staleIds: new Set(["f_tone", "f_date", "f_head"]),
        appliedIds: new Set(["f_tone"]),
        dismissedPatternKeys: new Set(["persona:qa|txt_head"]),
      }),
    ).toEqual(["f_date"]);
  });

  it("drops an id once its row leaves the open feed (pruned by the runner)", () => {
    expect(
      selectOutdatedFindingIds({
        rows: ROWS.filter((row) => row.findingId !== "f_date"),
        staleIds: new Set(["f_date"]),
        appliedIds: new Set(),
        dismissedPatternKeys: new Set(),
      }),
    ).toEqual([]);
  });
});

describe("persistOutdatedFindings", () => {
  it("reports each local outdated verdict to Convex once", () => {
    const markFindingOutdated = vi.fn(() => Promise.resolve(null));
    persistOutdatedFindings({ findingIds: ["f_date", "f_tone"], markFindingOutdated });
    expect(markFindingOutdated.mock.calls).toEqual([["f_date"], ["f_tone"]]);
  });

  it("swallows a failed call: the local verdict already shows it as Outdated", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const markFindingOutdated = vi.fn(() => Promise.reject(new Error("offline")));
    expect(() => persistOutdatedFindings({ findingIds: ["f_date"], markFindingOutdated })).not.toThrow();
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledWith("[personas] markFindingOutdated failed", expect.any(Error));
    warn.mockRestore();
  });
});
