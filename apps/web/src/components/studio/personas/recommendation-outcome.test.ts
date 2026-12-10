import { describe, expect, it } from "vitest";
import { getRecommendationOutcome, selectEarlierFindingRows } from "./recommendation-outcome";

describe("getRecommendationOutcome", () => {
  it("labels an outdated open finding Outdated with a reason, never Pending", () => {
    const outcome = getRecommendationOutcome({ status: "open", isActionable: true, isOutdated: true });
    expect(outcome.label).toBe("Outdated");
    expect(outcome.description).toBe(
      "An edit changed this part of the email after the agent checked it.",
    );
  });

  it("keeps the decided outcomes over the outdated flag", () => {
    expect(getRecommendationOutcome({ status: "applied", isActionable: true, isOutdated: true }).label).toBe("Applied");
    expect(getRecommendationOutcome({ status: "dismissed", isActionable: true, isOutdated: true }).label).toBe(
      "Dismissed",
    );
  });

  it("labels a persisted outdated row Outdated without the local flag (after a reload)", () => {
    const outcome = getRecommendationOutcome({ status: "outdated", isActionable: true });
    expect(outcome.label).toBe("Outdated");
    expect(outcome.description).toBe(
      "An edit changed this part of the email after the agent checked it.",
    );
    expect(getRecommendationOutcome({ status: "outdated", isActionable: false }).label).toBe("Outdated");
  });

  it("still says Pending and Informational for live findings", () => {
    expect(getRecommendationOutcome({ status: "open", isActionable: true }).label).toBe("Pending");
    expect(getRecommendationOutcome({ status: "open", isActionable: false }).label).toBe("Informational");
  });
});

describe("selectEarlierFindingRows", () => {
  it("lists decided findings and outdated open ones, in feed order", () => {
    const rows = [
      { findingId: "a", status: "open" as const },
      { findingId: "b", status: "open" as const },
      { findingId: "c", status: "applied" as const },
      { findingId: "d", status: "dismissed" as const },
    ];
    expect(
      selectEarlierFindingRows({ rows, outdatedIds: new Set(["b"]) }).map((row) => row.findingId),
    ).toEqual(["b", "c", "d"]);
  });

  it("lists persisted outdated rows with no local verdict", () => {
    const rows = [
      { findingId: "a", status: "open" as const },
      { findingId: "b", status: "outdated" as const },
      { findingId: "c", status: "applied" as const },
    ];
    expect(
      selectEarlierFindingRows({ rows, outdatedIds: new Set() }).map((row) => row.findingId),
    ).toEqual(["b", "c"]);
  });
});
