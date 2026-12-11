import { google } from "@ai-sdk/google";
import { generateDocumentOutline } from "@flock/agent";
import { checkDocumentIntegrity, renderToHTML, type EmailDocument } from "@flock/email-sdk";
import { generateObject } from "ai";
import { MOCK_MODEL_HEADER, MODEL_RESPONSE_HEADER } from "@/lib/chat-contract";
import { isDesignJudgeEnabled } from "@/lib/design-judge-flag";
import { selectIsMockForced } from "@/lib/demo/mock-authority";
import { captureEmailScreenshot, type EmailScreenshot } from "@/lib/mcp/email-screenshot";
import { reserveModelBudget } from "@/lib/model-budget";
import {
  createTraceId,
  hashIdentifier,
  logFailure,
  logRecord,
  summarizeError,
} from "@/lib/observability/log";
import { modelTelemetryFor } from "@/lib/observability/model-telemetry";
import { getSessionIdFromCookieHeader } from "@/lib/session-cookie";
import { resolveIsDemoDocument } from "../chat/demo-document";
import {
  designJudgeModelOutputSchema,
  designJudgeRequestBodySchema,
  normalizeDesignReview,
  type DesignJudgeErrorResponseBody,
  type DesignJudgeResponseBody,
  type DesignJudgeSkipReason,
} from "./contract";
import { buildDesignJudgeUserPrompt, DESIGN_JUDGE_SYSTEM_PROMPT } from "./prompt";

/*
  POST /api/design-judge — one look at a rendered email, for the chat agent.

  Body: { document, documentId?, brand?: { name } }.
  200 → { isChecked: true, review: { verdict, findings } }
      → { isChecked: false, reason }   (skipped: see DesignJudgeSkipReason)
  400 → invalid_json | invalid_document
  401 → no_session

  Called by the chat client right after a whole-email build lands (the
  rebuildEmail action, a composed createDraft), never after small edits.
  The review rides that build's tool result back to the model, which makes
  ONE round of targeted fixes. See components/studio/chat/design-review.ts.

  PIPELINE: render the document exactly as it sends (renderToHTML) →
  photograph it at desktop width in the same headless Chromium the MCP
  preview uses (lib/mcp/email-screenshot) → send the photo plus a compact
  outline (section and block ids, types, text snippets, set properties) to
  Gemini with a fixed rubric → normalize (prompt.ts, contract.ts).

  WHAT IT COSTS, AND WHO PAYS.
  - NO CREDIT. The judge runs because the agent built an email, not because
    the person asked for a check; the turn that built it was already charged
    by /api/chat. Charging again would make the person's balance move for
    work they never requested — the rule /api/personas applies to its
    ambient runs ("a cooldown throttles the system, a credit throttles a
    person").
  - THE SHARED MODEL BUDGET at AGENT priority (lib/model-budget.ts). The
    judge is optional, so it is the first thing to go when quota is short:
    it may never spend the reserve kept for chat, and a refusal is a quiet
    skip. No documentId is passed, so the one-agent-run-per-email-per-minute
    rule does not apply; a per-session throttle below stands in for it.
  - A SESSION. The caller must carry the studio's session cookie. That is a
    low bar (the cookie is client-chosen), which is why the budget and the
    throttle, not this check, are what bound the spend.
  - ONE ATTEMPT (maxRetries: 0), as everywhere on the shared budget: a 429
    retried is more of what ran out.

  NO MOCK REVIEW. A mocked turn (x-flock-mock, a demo document, no model
  key) gets `isChecked: false, reason: "mock"` rather than invented findings:
  a canned "fix" would send the scripted agent into an edit nobody wrote.
*/

export const runtime = "nodejs";
export const maxDuration = 60;

/*
  Same model as the persona reviewers and the chat default, for the reason
  run-review.ts gives at length: flash-lite's 15 RPM / 500 a day is the only
  bucket large enough to share, and it reads screenshots (the brand-kit
  extractor already sends it one).
*/
export const DESIGN_JUDGE_MODEL_ID = "gemini-3.5-flash-lite";

/*
  The model call's own ceiling. The client gives the whole request 25s, and
  the render and screenshot come out of the same budget.
*/
export const MODEL_TIMEOUT_MS = 18_000;

/*
  How much of each text block the outline shows. Enough to recognise a
  repeated headline or a "View in browser" line; the words themselves are
  in the screenshot.
*/
export const OUTLINE_MAX_TEXT_CHARS = 140;

/*
  At most one judge per browser session in this window, per server
  instance. A chat turn judges once; anything faster than this is not a
  chat turn.
*/
const MIN_INTERVAL_PER_SESSION_MS = 10_000;
const lastJudgeAtBySession = new Map<string, number>();

/*
  For tests: forget the per-session throttle.
*/
export function resetDesignJudgeThrottle(): void {
  lastJudgeAtBySession.clear();
}

function skipped(reason: DesignJudgeSkipReason): Response {
  const body: DesignJudgeResponseBody = { isChecked: false, reason };
  return Response.json(body);
}

function badRequest(body: DesignJudgeErrorResponseBody, status = 400): Response {
  return Response.json(body, { status });
}

export async function POST(request: Request): Promise<Response> {
  if (!isDesignJudgeEnabled()) {
    return skipped("disabled");
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return badRequest({ error: "invalid_json", message: "Request body must be valid JSON." });
  }
  const parsed = designJudgeRequestBodySchema.safeParse(payload);
  if (!parsed.success) {
    return badRequest({
      error: "invalid_document",
      message: 'Request body must be an object of the form { "document": EmailDocument }.',
    });
  }
  const doc = parsed.data.document as EmailDocument;
  if (!checkDocumentIntegrity(doc).isValid) {
    return badRequest({
      error: "invalid_document",
      message: "The document is structurally broken and cannot be rendered.",
    });
  }

  const sessionId = getSessionIdFromCookieHeader(request.headers.get("cookie"));
  if (sessionId === null) {
    return badRequest({ error: "no_session", message: "A studio session is required." }, 401);
  }

  const traceId = createTraceId();
  const sessionHash = hashIdentifier(sessionId);

  /*
    Mock first: it costs nothing to decide and spends nothing when it holds.
  */
  const isMockRequestedByClient = request.headers.get(MOCK_MODEL_HEADER) === "1";
  const isMockForced = selectIsMockForced({
    isMockRequestedByClient,
    isDemoDocument: isMockRequestedByClient
      ? false
      : await resolveIsDemoDocument({ documentId: parsed.data.documentId }),
  });
  if (isMockForced || !process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    logRecord({ tag: "flock.designJudge.skipped", traceId, sessionHash, reason: "mock" });
    return skipped("mock");
  }

  const nowMs = Date.now();
  const lastJudgeAtMs = lastJudgeAtBySession.get(sessionId);
  if (lastJudgeAtMs !== undefined && nowMs - lastJudgeAtMs < MIN_INTERVAL_PER_SESSION_MS) {
    logRecord({ tag: "flock.designJudge.skipped", traceId, sessionHash, reason: "throttled" });
    return skipped("throttled");
  }

  const budget = await reserveModelBudget({ priority: "agent" });
  if (!budget.isAllowed) {
    logRecord({
      tag: "flock.designJudge.skipped",
      traceId,
      sessionHash,
      reason: "budget",
      budgetReason: budget.reason,
    });
    return skipped("budget");
  }
  lastJudgeAtBySession.set(sessionId, nowMs);

  const startedAtMs = Date.now();
  let screenshot: EmailScreenshot;
  try {
    const html = await renderToHTML(doc);
    screenshot = await captureEmailScreenshot({ html, width: "desktop" });
  } catch (error) {
    logFailure({
      tag: "flock.designJudge.renderFailed",
      traceId,
      sessionHash,
      durationMs: Date.now() - startedAtMs,
      error: summarizeError(error),
    });
    return skipped("render_failed");
  }
  const renderMs = Date.now() - startedAtMs;

  const outline = generateDocumentOutline({
    doc,
    options: { depth: "full", maxTextChars: OUTLINE_MAX_TEXT_CHARS },
  });
  const brandName = parsed.data.brand?.name;
  const prompt = buildDesignJudgeUserPrompt({
    outline,
    ...(brandName === undefined ? {} : { brandName }),
    isScreenshotTruncated: screenshot.isTruncated,
  });

  const modelStartedAtMs = Date.now();
  try {
    const generated = await generateObject({
      model: google(DESIGN_JUDGE_MODEL_ID),
      schema: designJudgeModelOutputSchema,
      system: DESIGN_JUDGE_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            { type: "file", mediaType: screenshot.mimeType, data: screenshot.base64 },
          ],
        },
      ],
      abortSignal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
      telemetry: modelTelemetryFor({
        operation: "design.judge",
        traceId,
        isMock: false,
        sessionHash,
      }),
      maxRetries: 0,
      providerOptions: {
        google: {
          /*
            Some thought, not the default: spotting a mixed alignment or a
            sliver crop needs a look across the image, but default thinking
            would eat the latency budget the person is waiting through.
          */
          thinkingConfig: { thinkingLevel: "low" },
        },
      },
    });
    const review = normalizeDesignReview({ output: generated.object, doc });
    /*
      The cost-logging line (the personas runner's convention): which
      model, what it cost in tokens, and where the time went.
    */
    logRecord({
      tag: "flock.designJudge.request",
      traceId,
      sessionHash,
      model: DESIGN_JUDGE_MODEL_ID,
      usage: generated.usage,
      durationMs: Date.now() - startedAtMs,
      renderMs,
      modelMs: Date.now() - modelStartedAtMs,
      screenshotHeightPx: screenshot.heightPx,
      isScreenshotTruncated: screenshot.isTruncated,
      modelVerdict: generated.object.verdict,
      modelFindingCount: generated.object.findings.length,
      verdict: review.verdict,
      findingCount: review.findings.length,
      severities: review.findings.map((finding) => finding.severity),
    });
    const body: DesignJudgeResponseBody = { isChecked: true, review };
    return Response.json(body, { headers: { [MODEL_RESPONSE_HEADER]: DESIGN_JUDGE_MODEL_ID } });
  } catch (error) {
    logFailure({
      tag: "flock.designJudge.failed",
      traceId,
      sessionHash,
      model: DESIGN_JUDGE_MODEL_ID,
      durationMs: Date.now() - startedAtMs,
      renderMs,
      modelMs: Date.now() - modelStartedAtMs,
      error: summarizeError(error),
    });
    return skipped("model_failed");
  }
}
