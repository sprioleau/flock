import { emailDocumentSchema, type EmailDocument } from "@flock/email-sdk";
import { z } from "zod";

/*
  /api/design-judge wire contract — imported by the route and by the chat
  client that calls it after a whole-email build (isomorphic: Zod, types and
  pure helpers only, no server imports).

  THE VISUAL JUDGE. The chat agent builds whole emails blind: it plans
  sections from copy, the SDK composes them, and nothing ever LOOKS at the
  result. Manual testing found the same visible mistakes over and over (a
  centered headline over a left-aligned paragraph, "View in browser" set as
  body copy, a wide screenshot cropped to a sliver, sample "600 × 600" boxes
  left in, a headline repeated as the next heading). This route renders the
  email, photographs it, and asks a vision model for only those kinds of
  problems, so the agent can fix them in the same turn.
*/

export const DESIGN_JUDGE_API_PATH = "/api/design-judge";

/*
  The most findings one review returns. Six is already more than one fix
  round should attempt; the rest would be noise the agent has to read past.
*/
export const DESIGN_JUDGE_MAX_FINDINGS = 6;

/*
  Caps on the optional brand context, which is user-authored text and goes
  into the prompt as data.
*/
const MAX_BRAND_NAME_LENGTH = 120;

export const designJudgeRequestBodySchema = z.strictObject({
  /*
    The email to judge, rendered server-side exactly as it would send.
  */
  document: emailDocumentSchema,
  /*
    WHICH document, so the route can read its `isDemo` flag: a demo email
    never spends real inference (lib/demo/mock-authority.ts). Optional, and
    an untrusted string — it is only ever used to look that flag up.
  */
  documentId: z.string().min(1).max(200).optional(),
  /*
    Optional brand context. Only the name: the judge looks for broken
    layout, not off-brand taste, so it needs to know whose email it is and
    nothing more.
  */
  brand: z
    .strictObject({
      name: z.string().trim().min(1).max(MAX_BRAND_NAME_LENGTH),
    })
    .optional(),
});

export type DesignJudgeRequestBody = z.infer<typeof designJudgeRequestBodySchema>;

export const designFindingSeveritySchema = z.enum(["high", "medium", "low"]);
export type DesignFindingSeverity = z.infer<typeof designFindingSeveritySchema>;

/*
  What the MODEL returns. Prose fields carry no hard length caps and the
  findings array no `.max`: a model that writes one word too many or one
  finding too many would otherwise fail the whole structured call, and the
  call is worth more than the cap. Caps are applied afterwards, in
  normalizeDesignReview, where exceeding them costs a trimmed string instead
  of the review.
*/
export const designJudgeModelOutputSchema = z.object({
  verdict: z.enum(["pass", "fix"]),
  findings: z.array(
    z.object({
      severity: designFindingSeveritySchema,
      issue: z.string(),
      blockIds: z.array(z.string()),
      suggestedFix: z.string(),
    }),
  ),
});

export type DesignJudgeModelOutput = z.infer<typeof designJudgeModelOutputSchema>;

export interface DesignFinding {
  severity: DesignFindingSeverity;
  /*
    One sentence: what a reader sees that is wrong, and where.
  */
  issue: string;
  /*
    The blocks to change, every one of them present in the judged document.
    Empty when the problem belongs to the email as a whole (no footer).
  */
  blockIds: string[];
  /*
    One concrete edit that fixes it.
  */
  suggestedFix: string;
}

/*
  The review the chat agent reads, on the tool result of the build it judged.
*/
export interface DesignReview {
  /*
    "fix" exactly when at least one high or medium finding survived
    normalization — derived, never taken from the model (see below).
  */
  verdict: "pass" | "fix";
  findings: DesignFinding[];
}

export type DesignJudgeSkipReason =
  /*
    The feature flag is off on this deployment.
  */
  | "disabled"
  /*
    The deterministic mock is in force (x-flock-mock, a demo document, or no
    model key): there is no model to look with, and no point pretending.
  */
  | "mock"
  /*
    The shared model budget refused the call (chat's reserve, rate limits).
  */
  | "budget"
  /*
    The same browser asked again too soon.
  */
  | "throttled"
  /*
    The email could not be rendered or photographed.
  */
  | "render_failed"
  /*
    The model call failed or timed out.
  */
  | "model_failed";

export type DesignJudgeResponseBody =
  | { isChecked: true; review: DesignReview }
  /*
    A skipped review is a 200, not an error: it is an OUTCOME of asking (the
    judge is advisory and optional), and the client treats every skip the
    same way — the build's tool result goes out without a review.
  */
  | { isChecked: false; reason: DesignJudgeSkipReason };

export interface DesignJudgeErrorResponseBody {
  error: "invalid_json" | "invalid_document" | "no_session";
  message: string;
}

const MAX_ISSUE_LENGTH = 300;
const MAX_FIX_LENGTH = 300;
const MAX_BLOCK_IDS_PER_FINDING = 6;

const SEVERITY_RANK: Readonly<Record<DesignFindingSeverity, number>> = {
  high: 0,
  medium: 1,
  low: 2,
};

function clip(text: string, maxLength: number): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  return trimmed.length <= maxLength ? trimmed : `${trimmed.slice(0, maxLength - 1).trimEnd()}…`;
}

/*
  The model's output, made safe to hand to the chat agent:

  - block ids the document does not contain are dropped (an invented id would
    send the fix round after a block that is not there);
  - empty findings are dropped, and the rest capped at
    DESIGN_JUDGE_MAX_FINDINGS, most severe first;
  - the VERDICT IS DERIVED, not trusted. "fix" means "spend a fix round",
    and only a high or medium finding is worth one. A model that says "fix"
    over three low nitpicks, or "pass" over a placeholder image, is
    corrected here rather than obeyed.
*/
export function normalizeDesignReview({
  output,
  doc,
}: {
  output: DesignJudgeModelOutput;
  doc: EmailDocument;
}): DesignReview {
  const findings = output.findings
    .map((finding): DesignFinding => ({
      severity: finding.severity,
      issue: clip(finding.issue, MAX_ISSUE_LENGTH),
      blockIds: [...new Set(finding.blockIds.map((blockId) => blockId.trim()))]
        .filter((blockId) => Object.hasOwn(doc, blockId))
        .slice(0, MAX_BLOCK_IDS_PER_FINDING),
      suggestedFix: clip(finding.suggestedFix, MAX_FIX_LENGTH),
    }))
    .filter((finding) => finding.issue.length > 0)
    .map((finding, index) => ({ finding, index }))
    .sort(
      (left, right) =>
        SEVERITY_RANK[left.finding.severity] - SEVERITY_RANK[right.finding.severity] ||
        left.index - right.index,
    )
    .map(({ finding }) => finding)
    .slice(0, DESIGN_JUDGE_MAX_FINDINGS);
  return {
    verdict: findings.some((finding) => finding.severity !== "low") ? "fix" : "pass",
    findings,
  };
}

const designReviewSchema = z.object({
  verdict: z.enum(["pass", "fix"]),
  findings: z
    .array(
      z.object({
        severity: designFindingSeveritySchema,
        issue: z.string(),
        blockIds: z.array(z.string()),
        suggestedFix: z.string(),
      }),
    )
    .max(DESIGN_JUDGE_MAX_FINDINGS),
});

/*
  The client's reading of a response body: the review, or null for anything
  else (a skip, an error body, a shape this build does not recognise). The
  caller never has to tell those apart — every one of them means "send the
  tool result without a review".
*/
export function parseDesignJudgeResponse(body: unknown): DesignReview | null {
  if (typeof body !== "object" || body === null || !("isChecked" in body) || body.isChecked !== true) {
    return null;
  }
  const parsed = designReviewSchema.safeParse((body as { review?: unknown }).review);
  return parsed.success ? parsed.data : null;
}

/*
  The skip reason of a response body, for the client's log line.
*/
export function readDesignJudgeSkipReason(body: unknown): string {
  if (typeof body === "object" && body !== null) {
    if ("reason" in body && typeof body.reason === "string") return body.reason;
    if ("error" in body && typeof body.error === "string") return body.error;
  }
  return "unrecognised_response";
}
