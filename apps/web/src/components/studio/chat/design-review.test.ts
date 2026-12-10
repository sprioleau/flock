import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSampleDocument } from "@flock/email-sdk";
import type { DesignReview } from "@/app/api/design-judge/contract";
import type { RebuildEmailReport } from "@/lib/chat-contract";
import { toCreateDraftToolOutput, type CreateDraftOutcome } from "@/lib/create-draft-report";
import { getIsDesignCheckRunning } from "./design-check-activity";
import {
  createDesignJudgeTurnGate,
  finishCreateDraftWithDesignReview,
  finishRebuildWithDesignReview,
  REBUILD_DESIGN_FIX_NOTE,
  requestDesignReview,
  runTurnDesignReview,
  type DesignJudgeRunner,
  type RequestDesignReviewInput,
} from "./design-review";
import { settleClientToolCall } from "./use-flock-chat";

/*
  The chat client's side of the visual design judge: one judge per turn, only
  after a whole-email build that landed, and never able to break the build's
  tool result.
*/

const doc = createSampleDocument();

const FIX_REVIEW: DesignReview = {
  verdict: "fix",
  findings: [
    {
      severity: "high",
      issue: "The hero image is a grey placeholder box.",
      blockIds: ["img_g7h8"],
      suggestedFix: "Replace it with a real photo.",
    },
  ],
};

const PASS_REVIEW: DesignReview = { verdict: "pass", findings: [] };

const APPLIED_REPORT: RebuildEmailReport = {
  isApplied: true,
  sectionCount: 6,
  filledImageCount: 2,
  note: "Redesigned the email.",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  delete process.env.NEXT_PUBLIC_FLOCK_DESIGN_JUDGE;
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  delete process.env.NEXT_PUBLIC_FLOCK_DESIGN_JUDGE;
  vi.restoreAllMocks();
});

describe("requestDesignReview", () => {
  it("posts the document with its id and brand, and returns the review", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ isChecked: true, review: FIX_REVIEW }));
    const review = await requestDesignReview({
      doc,
      documentId: "doc_1",
      brandName: " Trailhead ",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(review).toEqual(FIX_REVIEW);
    const [path, init] = fetchImpl.mock.calls[0]! as unknown as [string, RequestInit];
    expect(path).toBe("/api/design-judge");
    expect(JSON.parse(init.body as string)).toEqual({
      document: doc,
      documentId: "doc_1",
      brand: { name: "Trailhead" },
    });
  });

  it("answers null and logs on a skip, an error status, a network failure or a timeout", async () => {
    const skip = vi.fn(async () => jsonResponse({ isChecked: false, reason: "budget" }));
    expect(await requestDesignReview({ doc, fetchImpl: skip as unknown as typeof fetch })).toBeNull();
    expect(console.info).toHaveBeenCalledWith(
      "[design-judge] skipped",
      expect.objectContaining({ reason: "budget" }),
    );

    const unauthorised = vi.fn(async () => jsonResponse({ error: "no_session" }, 401));
    expect(await requestDesignReview({ doc, fetchImpl: unauthorised as unknown as typeof fetch })).toBeNull();

    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await requestDesignReview({ doc, fetchImpl: offline as unknown as typeof fetch })).toBeNull();

    const hanging = vi.fn(
      (_path: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    );
    expect(
      await requestDesignReview({ doc, fetchImpl: hanging as unknown as typeof fetch, timeoutMs: 10 }),
    ).toBeNull();
    expect(console.warn).toHaveBeenCalledWith(
      "[design-judge] skipped",
      expect.objectContaining({ reason: "timeout" }),
    );
  });
});

describe("runTurnDesignReview", () => {
  const target = async (): Promise<RequestDesignReviewInput> => ({ doc });

  it("runs once per turn, until the next user turn resets the gate", async () => {
    const gate = createDesignJudgeTurnGate();
    const request = vi.fn(async () => FIX_REVIEW);
    const run = () =>
      runTurnDesignReview({ gate, toolCallId: "call_1", isMockTurn: false, loadTarget: target, request });
    expect(await run()).toEqual(FIX_REVIEW);
    expect(await run()).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    gate.reset();
    expect(await run()).toEqual(FIX_REVIEW);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("asks nothing when the flag is off or the turn is mocked", async () => {
    const request = vi.fn(async () => FIX_REVIEW);
    process.env.NEXT_PUBLIC_FLOCK_DESIGN_JUDGE = "false";
    expect(
      await runTurnDesignReview({
        gate: createDesignJudgeTurnGate(),
        toolCallId: "call_1",
        isMockTurn: false,
        loadTarget: target,
        request,
      }),
    ).toBeNull();
    delete process.env.NEXT_PUBLIC_FLOCK_DESIGN_JUDGE;
    expect(
      await runTurnDesignReview({
        gate: createDesignJudgeTurnGate(),
        toolCallId: "call_1",
        isMockTurn: true,
        loadTarget: target,
        request,
      }),
    ).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('marks the tool call as "checking the design" only while the check runs', async () => {
    let wasRunningDuringRequest = false;
    const request = vi.fn(async () => {
      wasRunningDuringRequest = getIsDesignCheckRunning("call_9");
      return PASS_REVIEW;
    });
    await runTurnDesignReview({
      gate: createDesignJudgeTurnGate(),
      toolCallId: "call_9",
      isMockTurn: false,
      loadTarget: target,
      request,
    });
    expect(wasRunningDuringRequest).toBe(true);
    expect(getIsDesignCheckRunning("call_9")).toBe(false);
  });

  it("answers null and clears the activity when the target cannot be read", async () => {
    const request = vi.fn(async () => FIX_REVIEW);
    expect(
      await runTurnDesignReview({
        gate: createDesignJudgeTurnGate(),
        toolCallId: "call_7",
        isMockTurn: false,
        loadTarget: async () => {
          throw new Error("convex offline");
        },
        request,
      }),
    ).toBeNull();
    expect(request).not.toHaveBeenCalled();
    expect(getIsDesignCheckRunning("call_7")).toBe(false);
  });
});

describe("finishRebuildWithDesignReview", () => {
  it("adds a fix review and the one-round instruction to the report", async () => {
    const report = await finishRebuildWithDesignReview({
      report: APPLIED_REPORT,
      builtDoc: doc,
      documentId: "doc_1",
      brandName: null,
      judge: async (loadTarget) => {
        expect(await loadTarget()).toEqual({ doc, documentId: "doc_1", brandName: null });
        return FIX_REVIEW;
      },
    });
    expect(report.designReview).toEqual(FIX_REVIEW);
    expect(report.note).toBe(`Redesigned the email. ${REBUILD_DESIGN_FIX_NOTE}`);
    expect(report.note).toContain("ONE round of targeted edits");
    expect(report.note).toContain("Do not call rebuildEmail again");
    expect(report.note).toContain("do not mention the check to the user unless they ask");
  });

  it("carries a pass review without asking for anything", async () => {
    const report = await finishRebuildWithDesignReview({
      report: APPLIED_REPORT,
      builtDoc: doc,
      documentId: null,
      brandName: null,
      judge: async () => PASS_REVIEW,
    });
    expect(report).toEqual({ ...APPLIED_REPORT, designReview: PASS_REVIEW });
  });

  it("never judges a rebuild that did not land", async () => {
    const judge = vi.fn<DesignJudgeRunner>(async () => FIX_REVIEW);
    const failed: RebuildEmailReport = { isApplied: false, sectionCount: 0, filledImageCount: 0, note: "Nothing was changed." };
    expect(
      await finishRebuildWithDesignReview({ report: failed, builtDoc: doc, documentId: null, brandName: null, judge }),
    ).toBe(failed);
    expect(judge).not.toHaveBeenCalled();
  });

  it("sends the plain report when the judge fails or finds nothing to say", async () => {
    for (const judge of [
      async () => {
        throw new Error("boom");
      },
      async () => null,
    ] satisfies DesignJudgeRunner[]) {
      expect(
        await finishRebuildWithDesignReview({ report: APPLIED_REPORT, builtDoc: doc, documentId: null, brandName: null, judge }),
      ).toEqual(APPLIED_REPORT);
    }
  });

  it("keeps the tool result a success when the judge throws inside the client tool call", async () => {
    const addToolOutput = vi.fn();
    settleClientToolCall({
      tool: "rebuildEmail",
      toolCallId: "call_1",
      execute: () =>
        finishRebuildWithDesignReview({
          report: APPLIED_REPORT,
          builtDoc: doc,
          documentId: null,
          brandName: null,
          judge: async () => {
            throw new Error("judge exploded");
          },
        }),
      toOutput: (report) => report,
      addToolOutput,
    });
    await vi.waitFor(() => expect(addToolOutput).toHaveBeenCalledTimes(1));
    expect(addToolOutput.mock.calls[0]![0]).toEqual({
      tool: "rebuildEmail",
      toolCallId: "call_1",
      output: APPLIED_REPORT,
    });
  });

  it("judges only the first of two rebuilds in one turn", async () => {
    const gate = createDesignJudgeTurnGate();
    const request = vi.fn(async () => FIX_REVIEW);
    const judge: DesignJudgeRunner = (loadTarget) =>
      runTurnDesignReview({ gate, toolCallId: "call_x", isMockTurn: false, loadTarget, request });
    const first = await finishRebuildWithDesignReview({ report: APPLIED_REPORT, builtDoc: doc, documentId: null, brandName: null, judge });
    const second = await finishRebuildWithDesignReview({ report: APPLIED_REPORT, builtDoc: doc, documentId: null, brandName: null, judge });
    expect(first.designReview).toEqual(FIX_REVIEW);
    expect(second).toEqual(APPLIED_REPORT);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("finishCreateDraftWithDesignReview", () => {
  const FULLY_PLANNED = {
    plannedSectionCount: 5,
    carriedOverSectionCount: 0,
    templateDefaultSectionCount: 0,
    substitutedSectionCount: 0,
    droppedSectionCount: 0,
  };

  function outcome(overrides: Partial<CreateDraftOutcome> = {}): CreateDraftOutcome {
    return {
      requestedCount: 2,
      createdDrafts: [
        { name: "Spring launch", ...FULLY_PLANNED },
        { name: "Spring launch 2", ...FULLY_PLANNED },
      ],
      isComposed: true,
      isSourceCopyCarryOverAllowed: true,
      failureNotice: null,
      theme: null,
      loadDesignReviewTarget: async () => ({ doc, documentId: "doc_new" }),
      ...overrides,
    };
  }

  it("puts the review on the first new draft and tells the model it cannot fix it from here", async () => {
    const report = await finishCreateDraftWithDesignReview({
      outcome: outcome(),
      brandName: "Trailhead",
      judge: async (loadTarget) => {
        expect(await loadTarget()).toEqual({ doc, documentId: "doc_new", brandName: "Trailhead" });
        return FIX_REVIEW;
      },
    });
    expect(report.createdDrafts[0]!.designReview).toEqual(FIX_REVIEW);
    expect(report.createdDrafts[1]!.designReview).toBeUndefined();
    expect(report.note).toContain('A visual check of "Spring launch" found problems');
    expect(report.note).toContain("createDraft must not be called again");
    expect(report.note).toContain('offer to fix them once the user opens "Spring launch"');
  });

  it("does not judge empty starters, partial runs or failures", async () => {
    const judge = vi.fn<DesignJudgeRunner>(async () => FIX_REVIEW);
    for (const overrides of [
      { isComposed: false },
      { failureNotice: "Only some of the new drafts could be created (connection error)." },
      { createdDrafts: [] },
      { loadDesignReviewTarget: undefined },
    ] satisfies Partial<CreateDraftOutcome>[]) {
      const input = outcome(overrides);
      expect(await finishCreateDraftWithDesignReview({ outcome: input, brandName: null, judge })).toEqual(
        toCreateDraftToolOutput(input),
      );
    }
    expect(judge).not.toHaveBeenCalled();
  });

  it("sends the plain report when the judge throws", async () => {
    const input = outcome();
    expect(
      await finishCreateDraftWithDesignReview({
        outcome: input,
        brandName: null,
        judge: async () => {
          throw new Error("boom");
        },
      }),
    ).toEqual(toCreateDraftToolOutput(input));
  });
});
