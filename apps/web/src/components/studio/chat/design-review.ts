import type { EmailDocument } from "@flock/email-sdk";
import {
  DESIGN_JUDGE_API_PATH,
  parseDesignJudgeResponse,
  readDesignJudgeSkipReason,
  type DesignJudgeRequestBody,
  type DesignReview,
} from "@/app/api/design-judge/contract";
import type { CreateDraftReport, RebuildEmailReport } from "@/lib/chat-contract";
import { toCreateDraftToolOutput, type CreateDraftOutcome } from "@/lib/create-draft-report";
import { isDesignJudgeEnabled } from "@/lib/design-judge-flag";
import { setDesignCheckRunning } from "./design-check-activity";

/*
  The browser half of the visual design judge.

  WHEN IT RUNS: right after a WHOLE-EMAIL build lands — the rebuildEmail
  action, or the first composed draft of a createDraft call — and never
  after the small edits that follow. The review rides that build's tool
  result back to the model, whose instructions (packages/agent system prompt
  and the rebuildEmail description) say to fix the high and medium findings
  once, with targeted edits.

  ONE JUDGE PER TURN (createDesignJudgeTurnGate). The fix round is made of
  ordinary edits, which never ask for a judge, and a second whole-email build
  in the same turn does not get one either: a judge → fix → judge loop would
  spend the shared quota and the person's patience on diminishing returns.

  NEVER IN THE WAY. Every failure (off, mock turn, network, a skip, a timeout
  after DESIGN_JUDGE_CLIENT_TIMEOUT_MS) resolves to null and the build's
  report goes out exactly as it would have without the judge. The judge can
  add to a tool result; it can never break one.
*/

/*
  How long a build's tool result waits for its review. The person is
  watching "Checking the design" for this long at worst.
*/
export const DESIGN_JUDGE_CLIENT_TIMEOUT_MS = 25_000;

/*
  One judge per user turn. `claim` answers true exactly once until `reset`,
  which the controller calls when a new user turn begins.
*/
export interface DesignJudgeTurnGate {
  claim(): boolean;
  reset(): void;
}

export function createDesignJudgeTurnGate(): DesignJudgeTurnGate {
  let isClaimed = false;
  return {
    claim: () => {
      if (isClaimed) return false;
      isClaimed = true;
      return true;
    },
    reset: () => {
      isClaimed = false;
    },
  };
}

export interface RequestDesignReviewInput {
  doc: EmailDocument;
  documentId?: string | null;
  brandName?: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/*
  Ask /api/design-judge about one email. Null for anything but a review.
*/
export async function requestDesignReview({
  doc,
  documentId = null,
  brandName = null,
  fetchImpl = fetch,
  timeoutMs = DESIGN_JUDGE_CLIENT_TIMEOUT_MS,
}: RequestDesignReviewInput): Promise<DesignReview | null> {
  const body: DesignJudgeRequestBody = {
    document: doc,
    ...(documentId === null ? {} : { documentId }),
    ...(brandName === null || brandName.trim().length === 0
      ? {}
      : { brand: { name: brandName.trim().slice(0, 120) } }),
  };
  const startedAtMs = Date.now();
  try {
    const response = await fetchImpl(DESIGN_JUDGE_API_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const json: unknown = await response.json().catch(() => null);
    const review = parseDesignJudgeResponse(json);
    if (review === null) {
      console.info("[design-judge] skipped", {
        reason: readDesignJudgeSkipReason(json),
        status: response.status,
        durationMs: Date.now() - startedAtMs,
      });
    }
    return review;
  } catch (error) {
    console.warn("[design-judge] skipped", {
      reason: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "request_failed",
      message: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - startedAtMs,
    });
    return null;
  }
}

/*
  The gate, the flag and the "Checking the design" beat around one review.

  `loadDoc` is called only after the gate is claimed, so a turn that will
  not be judged never pays for reading a draft back. It is the CALLER's job
  to call this only for a build that actually landed.
*/
export async function runTurnDesignReview({
  gate,
  toolCallId,
  isMockTurn,
  loadTarget,
  request = requestDesignReview,
}: {
  gate: DesignJudgeTurnGate;
  toolCallId: string;
  /*
    The scripted mock model cannot act on a review, and the route would
    refuse to spend on one anyway: no request at all.
  */
  isMockTurn: boolean;
  loadTarget: () => Promise<Omit<RequestDesignReviewInput, "fetchImpl" | "timeoutMs"> | null>;
  request?: (input: RequestDesignReviewInput) => Promise<DesignReview | null>;
}): Promise<DesignReview | null> {
  if (!isDesignJudgeEnabled() || isMockTurn || !gate.claim()) {
    return null;
  }
  setDesignCheckRunning(toolCallId, true);
  try {
    const target = await loadTarget();
    return target === null ? null : await request(target);
  } catch (error) {
    console.warn("[design-judge] skipped", {
      reason: "target_unavailable",
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  } finally {
    setDesignCheckRunning(toolCallId, false);
  }
}

/*
  The instruction that travels with a "fix" review on rebuildEmail's result.
  Said here as well as in the system prompt because this is where the model
  is looking when it decides what to do next.
*/
export const REBUILD_DESIGN_FIX_NOTE =
  "A visual check of the rebuilt email found problems a reader would see (designReview.findings). Fix the high and medium ones now, in ONE round of targeted edits to the blocks each finding names; skip the low ones. Do not call rebuildEmail again, and do not mention the check to the user unless they ask about it.";

export function withRebuildDesignReview(
  report: RebuildEmailReport,
  review: DesignReview | null,
): RebuildEmailReport {
  if (review === null) return report;
  return {
    ...report,
    note: review.verdict === "fix" ? `${report.note} ${REBUILD_DESIGN_FIX_NOTE}` : report.note,
    designReview: review,
  };
}

/*
  A new draft is NOT the document this turn edits — the agent's edit tools
  cannot reach it, and calling createDraft again would add a second draft —
  so a "fix" review here cannot be acted on in this turn. The findings stay
  on the result (and so in the transcript) for when the person opens that
  draft, and the model offers to fix them, in plain words.
*/
export function getCreateDraftDesignFixNote(draftName: string): string {
  return `A visual check of "${draftName}" found problems a reader would see (its designReview.findings). Your editing tools cannot reach that draft from this turn and createDraft must not be called again, so do not try to fix them now. Instead, in one short sentence, name its high and medium problems in plain words and offer to fix them once the user opens "${draftName}"; do not mention a review or a check.`;
}

export function withCreateDraftDesignReview({
  report,
  draftIndex,
  review,
}: {
  report: CreateDraftReport;
  draftIndex: number;
  review: DesignReview | null;
}): CreateDraftReport {
  const draft = report.createdDrafts[draftIndex];
  if (review === null || draft === undefined) return report;
  return {
    ...report,
    createdDrafts: report.createdDrafts.map((candidate, index) =>
      index === draftIndex ? { ...candidate, designReview: review } : candidate,
    ),
    note:
      review.verdict === "fix"
        ? `${report.note} ${getCreateDraftDesignFixNote(draft.name)}`
        : report.note,
  };
}

/*
  What a build hands the judge: a way to read the email it built. Resolves
  to the review or null, and in practice never throws (runTurnDesignReview
  catches); the finishers below guard against it anyway, because a thrown
  judge must not turn a landed build into a failed tool call.
*/
export type DesignJudgeRunner = (
  loadTarget: () => Promise<Omit<RequestDesignReviewInput, "fetchImpl" | "timeoutMs"> | null>,
) => Promise<DesignReview | null>;

/*
  rebuildEmail's tool result, with the review of the email it built. A
  build that did not land is reported as is and costs the turn no judge.
*/
export async function finishRebuildWithDesignReview({
  report,
  builtDoc,
  documentId,
  brandName,
  judge,
}: {
  report: RebuildEmailReport;
  /*
    The document as it stood the moment the rebuild applied — read then, so
    the person's next keystroke is not what gets judged.
  */
  builtDoc: EmailDocument;
  documentId: string | null;
  brandName: string | null;
  judge: DesignJudgeRunner;
}): Promise<RebuildEmailReport> {
  if (!report.isApplied) return report;
  try {
    const review = await judge(async () => ({ doc: builtDoc, documentId, brandName }));
    return withRebuildDesignReview(report, review);
  } catch {
    return report;
  }
}

/*
  createDraft's tool result, with the review of its first new draft. Only a
  composed call that created every draft it planned is judged: empty
  starters have nothing to look at, and a partial run's report is already
  about what went wrong.
*/
export async function finishCreateDraftWithDesignReview({
  outcome,
  brandName,
  judge,
}: {
  outcome: CreateDraftOutcome;
  brandName: string | null;
  judge: DesignJudgeRunner;
}): Promise<CreateDraftReport> {
  const report = toCreateDraftToolOutput(outcome);
  const loadDesignReviewTarget = outcome.loadDesignReviewTarget;
  if (
    !report.isCreated ||
    !outcome.isComposed ||
    outcome.failureNotice !== null ||
    loadDesignReviewTarget === undefined
  ) {
    return report;
  }
  try {
    const review = await judge(async () => {
      const target = await loadDesignReviewTarget();
      return target === null ? null : { ...target, brandName };
    });
    return withCreateDraftDesignReview({ report, draftIndex: 0, review });
  } catch {
    return report;
  }
}
