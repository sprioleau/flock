import { describe, expect, it } from "vitest";
import { createSampleDocument } from "@flock/email-sdk";
import {
  DESIGN_JUDGE_MAX_FINDINGS,
  designJudgeModelOutputSchema,
  designJudgeRequestBodySchema,
  normalizeDesignReview,
  parseDesignJudgeResponse,
  readDesignJudgeSkipReason,
  type DesignJudgeModelOutput,
} from "./contract";

const doc = createSampleDocument();

function finding(
  overrides: Partial<DesignJudgeModelOutput["findings"][number]> = {},
): DesignJudgeModelOutput["findings"][number] {
  return {
    severity: "medium",
    issue: "The hero headline is centered but its paragraph is left aligned.",
    blockIds: ["txt_e5f6"],
    suggestedFix: "Center the paragraph.",
    ...overrides,
  };
}

describe("designJudgeRequestBodySchema", () => {
  it("accepts a document with optional brand and document id", () => {
    expect(
      designJudgeRequestBodySchema.safeParse({
        document: doc,
        documentId: "doc_1",
        brand: { name: "Trailhead" },
      }).success,
    ).toBe(true);
    expect(designJudgeRequestBodySchema.safeParse({ document: doc }).success).toBe(true);
  });

  it("refuses a missing or invalid document and unknown fields", () => {
    expect(designJudgeRequestBodySchema.safeParse({}).success).toBe(false);
    expect(designJudgeRequestBodySchema.safeParse({ document: { root: 1 } }).success).toBe(false);
    expect(designJudgeRequestBodySchema.safeParse({ document: doc, extra: true }).success).toBe(false);
    expect(
      designJudgeRequestBodySchema.safeParse({ document: doc, brand: { name: "x".repeat(500) } }).success,
    ).toBe(false);
  });
});

describe("designJudgeModelOutputSchema", () => {
  it("does not cap the findings array (caps are applied after parsing)", () => {
    const output = { verdict: "fix", findings: Array.from({ length: 9 }, () => finding()) };
    expect(designJudgeModelOutputSchema.safeParse(output).success).toBe(true);
  });

  it("refuses an unknown severity or verdict", () => {
    expect(
      designJudgeModelOutputSchema.safeParse({ verdict: "maybe", findings: [] }).success,
    ).toBe(false);
    expect(
      designJudgeModelOutputSchema.safeParse({
        verdict: "fix",
        findings: [{ ...finding(), severity: "critical" }],
      }).success,
    ).toBe(false);
  });
});

describe("normalizeDesignReview", () => {
  it("drops block ids the document does not contain", () => {
    const review = normalizeDesignReview({
      output: { verdict: "fix", findings: [finding({ blockIds: ["txt_e5f6", "txt_zzzz", " btn_t9u0 "] })] },
      doc,
    });
    expect(review.findings[0]!.blockIds).toEqual(["txt_e5f6", "btn_t9u0"]);
  });

  it("caps findings at the maximum, most severe first, keeping model order within a severity", () => {
    const findings = [
      finding({ severity: "low", issue: "low 1" }),
      finding({ severity: "medium", issue: "medium 1" }),
      finding({ severity: "high", issue: "high 1" }),
      finding({ severity: "low", issue: "low 2" }),
      finding({ severity: "high", issue: "high 2" }),
      finding({ severity: "medium", issue: "medium 2" }),
      finding({ severity: "low", issue: "low 3" }),
      finding({ severity: "low", issue: "low 4" }),
    ];
    const review = normalizeDesignReview({ output: { verdict: "fix", findings }, doc });
    expect(review.findings).toHaveLength(DESIGN_JUDGE_MAX_FINDINGS);
    expect(review.findings.map((item) => item.issue)).toEqual([
      "high 1",
      "high 2",
      "medium 1",
      "medium 2",
      "low 1",
      "low 2",
    ]);
  });

  it("derives the verdict: only a high or medium finding asks for a fix", () => {
    expect(
      normalizeDesignReview({ output: { verdict: "fix", findings: [finding({ severity: "low" })] }, doc })
        .verdict,
    ).toBe("pass");
    expect(
      normalizeDesignReview({ output: { verdict: "pass", findings: [finding({ severity: "high" })] }, doc })
        .verdict,
    ).toBe("fix");
    expect(normalizeDesignReview({ output: { verdict: "fix", findings: [] }, doc })).toEqual({
      verdict: "pass",
      findings: [],
    });
  });

  it("drops empty findings and clips long prose", () => {
    const review = normalizeDesignReview({
      output: {
        verdict: "fix",
        findings: [finding({ issue: "   " }), finding({ issue: "x".repeat(1000), suggestedFix: "a\n\nb" })],
      },
      doc,
    });
    expect(review.findings).toHaveLength(1);
    expect(review.findings[0]!.issue.length).toBeLessThanOrEqual(300);
    expect(review.findings[0]!.issue.endsWith("…")).toBe(true);
    expect(review.findings[0]!.suggestedFix).toBe("a b");
  });
});

describe("parseDesignJudgeResponse", () => {
  it("reads a checked review", () => {
    const review = { verdict: "fix", findings: [finding()] };
    expect(parseDesignJudgeResponse({ isChecked: true, review })).toEqual(review);
  });

  it("answers null for skips, errors and unrecognised shapes", () => {
    expect(parseDesignJudgeResponse({ isChecked: false, reason: "mock" })).toBeNull();
    expect(parseDesignJudgeResponse({ error: "no_session" })).toBeNull();
    expect(parseDesignJudgeResponse(null)).toBeNull();
    expect(parseDesignJudgeResponse("ok")).toBeNull();
    expect(parseDesignJudgeResponse({ isChecked: true, review: { verdict: "fix" } })).toBeNull();
    expect(
      parseDesignJudgeResponse({
        isChecked: true,
        review: { verdict: "fix", findings: Array.from({ length: 7 }, () => finding()) },
      }),
    ).toBeNull();
  });

  it("names the skip reason for the client log", () => {
    expect(readDesignJudgeSkipReason({ isChecked: false, reason: "budget" })).toBe("budget");
    expect(readDesignJudgeSkipReason({ error: "no_session" })).toBe("no_session");
    expect(readDesignJudgeSkipReason(42)).toBe("unrecognised_response");
  });
});
