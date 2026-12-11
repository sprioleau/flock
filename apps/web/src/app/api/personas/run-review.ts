import "server-only";
import { google } from "@ai-sdk/google";
import { generateDocumentOutline } from "@flock/agent";
import type { EmailDocument } from "@flock/email-sdk";
import { generateObject } from "ai";
import type { ConvexHttpClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { CreditCharge } from "@/lib/auth/credits";
import { formatBrandNotesContextLine } from "@/lib/brand-notes";
import { reserveModelBudget } from "@/lib/model-budget";
import { selectIsMockForced } from "@/lib/demo/mock-authority";
import { createTraceId, logFailure, logRecord, summarizeError } from "@/lib/observability/log";
import {
  modelTelemetryFor,
  type ModelTelemetryContext,
} from "@/lib/observability/model-telemetry";
import { stableStringify } from "@/lib/suggestions/serialize-block";
import { getReviewSkipReason, type ReviewableContent } from "@/lib/personas/reviewable-content";
import { MOCK_MODEL_ID } from "../chat/constants";
import { selectSeededFinding } from "./demo-findings";
import { runnerOutputSchema, type RunnerOutputFinding } from "./finding-schema";
import {
  logFindingOutcomes,
  normalizeRunnerFindings,
  type NormalizedFinding,
} from "./normalize-findings";
import { describePersonaRunFailure } from "./run-failure";
import { isTransientProviderError, withTransientRetry } from "./transient-retry";

/*
  One persona review of one email, apart from how the caller signed in.

  POST /api/personas (the editor, known by cookie) and the MCP review_email
  tool (an agent, known by bearer token) both call runPersonaReview. What
  differs between them is only WHO pays and how the run is labelled in
  telemetry, so those arrive as PersonaReviewServices; everything else (the
  gates, the prompt, the model call, normalization, persistence and the
  presence choreography) is shared. The route's header explains the design.
*/

export interface PersonaReviewServices {
  /*
    Reads the document and personas and writes findings and presence. The
    functions it calls are public, so any client works.
  */
  convex: ConvexHttpClient;
  /*
    Charges the one credit a manual review costs. isMockRun is true only
    for a run the server itself knows is free.
  */
  chargeCredit(args: { isMockRun: boolean }): Promise<CreditCharge>;
  /*
    A hashed caller id for model telemetry, or null.
  */
  sessionHash: string | null;
}

export type PersonaReviewResult =
  | {
      kind: "reviewed";
      documentId: Id<"documents">;
      personas: PersonaRow[];
      findings: NormalizedFinding[];
      usage: unknown;
      isMockRun: boolean;
      modelId: string;
    }
  | { kind: "skipped"; reason: string }
  | { kind: "failed"; status: number; message: string };

/*
  What a manual review costs: one credit for the whole batched call, however
  many personas take part.
*/
export const REVIEW_CREDIT_COST = 1;

/*
  A run the server can vouch for as free: a demo document, or a deployment
  with no model key at all. A client's mock header is never one of them.
*/
export function selectIsFreeReview({ isDemoDocument }: { isDemoDocument: boolean }): boolean {
  return isDemoDocument || !process.env.GOOGLE_GENERATIVE_AI_API_KEY;
}

/*
  Model for the batched persona analysis call. Plenty for a one-shot
  structured findings pass over a ~1K-token outline.

  This id was once chosen to be DIFFERENT from the chat pipeline's, because
  Gemini free-tier quotas are per-model and a reactive runner must not starve
  the user-initiated chat agent. That isolation is GONE and its loss was
  deliberate: on 2026-08-04 constants.ts moved DEFAULT_GEMINI_MODEL_ID to
  this same id, so every caller now shares one bucket.

  Do not "restore" the isolation by moving this back to gemini-3.6-flash.
  The numbers in constants.ts are why: flash-lite is 15 RPM / 500 per day
  against 5 RPM / 20 per day for every alternative. A private 20-per-day
  bucket is worse for this runner than a fifth of a 500-per-day one, and it
  would cap the whole deployment at 20 chat turns to buy that. Shared and
  large beats isolated and tiny.
*/
export const PERSONA_MODEL_ID = "gemini-3.5-flash-lite";

/*
  Hard timeout on the one analysis call.
*/
const GENERATION_TIMEOUT_MS = 45_000;

/*
  How much of each text block's words the outline shows the personas
  (the generator's own default is 60). See the outline call for why the
  copy-rewrite capability makes the default too narrow to be honest.
*/
export const PERSONA_OUTLINE_MAX_TEXT_CHARS = 400;

/*
  Server backstop between runs per document (client cooldowns are the real gate).
*/
const MIN_RUN_INTERVAL_MS = 20_000;

/*
  Brief visible "reading" beat before the call — presentation smoothing only
  (§3.5: the one theatrical liberty; the statuses themselves are real).
*/
const READING_BEAT_MS = 800;

/*
  Per-persona random stagger on the reading/thinking transition writes
  (owner feedback 2026-07-31: personas must not flip states in lockstep —
  the same de-synchronization ask as the client-side walk randomization,
  applied to the phase EDGES, and server-driven so every collaborator sees
  the same offsets). Presentation smoothing only; adds ≤ ~1s to a run.
*/
const READING_STAGGER_MAX_MS = 900;
const THINKING_STAGGER_MAX_MS = 600;

/*
  Visible "thinking" beat for mock runs (no real model latency to show).
*/
const MOCK_THINKING_BEAT_MS = 1_400;

/*
  ---------------------------------------------------------------------------
  Model output schema — intent-level findings (deterministic translation to
  ops happens below, never inside the model). Lives in finding-schema.ts
  (with the long-label truncation backstop) so the reliability contract is
  unit-testable — see that module's header for why prose fields carry NO
  hard length caps.
  ---------------------------------------------------------------------------
*/

/*
  ---------------------------------------------------------------------------
  Shared static persona-conduct layer (byte-identical every request — part of
  the cacheable prefix together with SYSTEM_STATIC).
  ---------------------------------------------------------------------------
*/

/*
  The reviewer prompt is self-contained on purpose. It used to be prefixed
  with SYSTEM_STATIC, the chat EDITOR's instructions (call tools, add
  sections, use globals), which told a reviewer how to edit an email it was
  told not to edit. All a reviewer needs is how to read the outline, which
  is the first paragraph below.
*/
export const PERSONA_CONDUCT_STATIC = `## Advisory persona review

The email is shown as an outline: one line per block, indented under its parent, each starting with the block's id (a type prefix and 4 characters, e.g. btn_x9k3 for a button, txt_e5f6 for text) followed by its visible content and its set properties as key=value. A text block lists its paragraphs and headings separated by " | ".

You are NOT editing this email. You are a panel of advisory reviewer personas, each defined below. The user just made an edit; review the CURRENT document as each persona and report findings.

Rules for every persona:
- Emit at most 2 findings per persona, and only issues that persona's definition genuinely covers. Zero findings is a perfectly good answer — never invent a nitpick to have something to say.
- Tag every finding with the persona's slug in personaSlug.
- In title, description and targetBlockNames, refer to content ONLY by what the user can see ("the heading 'Spring sale'", "the button labeled 'Buy now'") — internal block ids must never appear in that prose. Put ids only in targetBlockIds, proposedEdits.blockId and proposedCopyEdits.blockId, copied exactly from the outline.
- Keep those visible-content quotes SHORT: when a label or heading is long, quote just its first few words followed by an ellipsis ("the button labeled 'Join thousands of happy…'").
- ALWAYS propose the fix itself when you can express it. A finding the user can accept in one press is worth several a user has to go and ask for.
- When the fix is a change to block properties (colors, alignment, sizes, a button's label, an image's alt text or href), include proposedEdits with the exact property values.
- When the fix is a change to the WORDS of a text block, include proposedCopyEdits: the block's id and its complete new wording as PLAIN TEXT. Write out every word the block should say afterwards, not just the part you changed, with ONE LINE per paragraph or heading the block already has, in the same order — the outline shows those pieces separated by " | ", so a block listed as \`h2|p\` takes two lines. Never write JSON or markup; the heading levels, alignment and styling are kept for you.
- Two limits on a copy rewrite, so it is never destructive: give at least as many lines as the block has pieces (a shorter rewrite would delete a paragraph and is refused), and do not rewrite a block whose outline line shows mixed inline styling on the words themselves (a +link or +bold spanning part of the text) — that formatting cannot survive a reword, so describe the change instead.
- ALWAYS fill suggestedPrompt, even when you propose edits: a short ready-to-send message (1-3 sentences) the user could send to their email-editing assistant to resolve the finding. Write it in the user's first-person voice ("Replace the hero image's placeholder link — help me pick a real image URL from my website."), name the content by its visible text, and make it actionable. It is the fallback the user sees if your edits cannot be applied.
- In proposedEdits, use only a property the target block's type actually has (a button's label, a text block's textColor, an image's alt). If the fix needs anything else, describe it and leave it to suggestedPrompt.
- Findings must be about the document as it is NOW (the outline below is current).
- Never use the Oxford comma in anything the user reads (titles, descriptions, suggestedPrompt and copy rewrites): write "red, white and blue", not "red, white, and blue".`;

/*
  ---------------------------------------------------------------------------
  In-memory run state (demo-scale, single instance — the brand-kit pattern)
  ---------------------------------------------------------------------------
*/

interface DocumentRunState {
  lastRunStartedAtMs: number;
  /*
    Outline + enabled-set fingerprint of the last completed run.
  */
  lastRunKey: string | null;
  /*
    What the last completed editor-triggered run reviewed (reviewable-content.ts),
    so an ambient run whose only changes since are placeholder edits skips.
  */
  lastReviewedContent: ReviewableContent | null;
  isRunInFlight: boolean;
}

const runStateByDocument = new Map<string, DocumentRunState>();

function getRunState(documentId: string): DocumentRunState {
  let state = runStateByDocument.get(documentId);
  if (state === undefined) {
    state = { lastRunStartedAtMs: 0, lastRunKey: null, lastReviewedContent: null, isRunInFlight: false };
    runStateByDocument.set(documentId, state);
  }
  return state;
}

/*
  ---------------------------------------------------------------------------
  Helpers
  ---------------------------------------------------------------------------
*/

export type PersonaRow = {
  slug: string;
  name: string;
  color: string;
  capabilityMode: "advisory";
  personaMarkdown: string;
  cooldownSeconds: number;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/*
  Findings for a run that will not call a model — `x-flock-mock: 1`, a
  deployment with no key, or (since demo-mode.md stage 2) a document whose row
  says `isDemo`. Everything downstream of the call stays real: dry-run
  validation, Convex persistence, cross-tab delivery, the whole presence
  choreography.

  ONE SOURCE: the seeded fixture (demo-findings.ts), served while the
  document still IS the demo seed email. Two recommendations written to pair
  with the two problems planted in that email, each carrying an op the
  visitor can apply in one press.

  NO FINDING when the fixture does not match. There used to be a generic
  fallback ("Mock note from <agent>", citing the mock header and the missing
  model key) for every other mocked run, and a public /demo visitor who
  edited the seeded blocks got that developer note as a real suggestion. An
  agent with nothing true to say says nothing; the developer explanation
  lives only in the run's log line (`findingSource`, `mockNote`).

  Real model runs never reach this function.
*/
function buildMockRunnerOutput({
  doc,
  personas,
}: {
  doc: EmailDocument;
  personas: PersonaRow[];
}): { findings: RunnerOutputFinding[]; findingSource: string } {
  const findings = personas
    .map((persona) => selectSeededFinding({ doc, personaSlug: persona.slug }))
    .filter((finding): finding is RunnerOutputFinding => finding !== null);
  return { findings, findingSource: findings.length > 0 ? "demo-seed" : "mock-no-seed-match" };
}

/*
  Developer-facing note for the run's log line on mocked runs (never shown to people).
*/
const MOCK_RUN_LOG_NOTE =
  "Deterministic mock run (x-flock-mock, demo document or no model key): no Gemini call. Only the demo seed fixture produces findings.";

export type OpenFindingRow = FunctionReturnType<typeof api.personaFindings.listOpenFindings>[number];

/*
  Dismissal identity — MUST match the client's buildPatternKey (use-persona-advisors.ts).
*/
export function buildFindingPatternKey({
  personaSlug,
  targetBlockIds,
}: {
  personaSlug: string;
  targetBlockIds: string[];
}): string {
  return `persona:${personaSlug}|${[...targetBlockIds].sort().join(",")}`;
}

/*
  A persisted finding is stale when ANY snapshotted block drifted from this
  run's doc (or vanished). Checks every `targetSnapshots` key — that map
  covers the ops' blocks too, so fresh ⇒ the stored ops still apply.
*/
export function isFindingStale({ doc, row }: { doc: EmailDocument; row: OpenFindingRow }): boolean {
  return Object.entries(row.targetSnapshots).some(([blockId, snapshot]) => {
    const block = doc[blockId as keyof EmailDocument];
    return block === undefined || stableStringify(block) !== snapshot;
  });
}

/*
  §5.6b turn-input dedup: a persona sees its own (and its peers') still-open
  findings so it never re-flags what it already flagged. PER-REQUEST content —
  this string may only ever be appended in the fresh-tokens-last position.
*/
function buildOpenFindingsContext(rows: OpenFindingRow[]): string | null {
  if (rows.length === 0) {
    return null;
  }
  const lines = rows.map(
    (row) =>
      `- [${row.personaSlug}] ${row.title} (about: ${row.targetBlockIds.join(", ")})`,
  );
  return [
    "Findings already reported and still open — do NOT re-report these or minor variations of them; only report genuinely new issues:",
    ...lines,
  ].join("\n");
}

/*
  ---------------------------------------------------------------------------

/*
  ---------------------------------------------------------------------------
  The runner
  ---------------------------------------------------------------------------
*/

/*
  The brand notes of the email's brand kit as a prompt block, so a reviewer
  holds the draft to the brand's voice, banned words and offer rules. A read
  failure or a kit with no notes gives null and the review runs as before.
*/
async function readBrandNotesBlock({
  convex,
  canvasId,
}: {
  convex: PersonaReviewServices["convex"];
  canvasId: Id<"canvases">;
}): Promise<string | null> {
  try {
    const resolved = await convex.query(api.brandKits.getBrandKitForCanvas, { canvasId });
    if (resolved === null) {
      return null;
    }
    return formatBrandNotesContextLine({ brandName: resolved.kit.name, notes: resolved.kit.notes });
  } catch {
    return null;
  }
}

export async function runPersonaReview({
  documentKey,
  personaSlugs,
  triggerSummary,
  isManualSweep,
  isMockRequestedByClient,
  isSkippedWhenNothingToReview = false,
  services,
}: {
  documentKey: string;
  personaSlugs: string[];
  triggerSummary: string | undefined;
  isManualSweep: boolean;
  isMockRequestedByClient: boolean;
  /*
    The editor's agents (POST /api/personas) pass true: a document with no
    real content (only placeholders and sample copy, e.g. right after Clear
    content) is skipped as "no-real-content", and an AMBIENT run whose only
    changes since the last pass are placeholder edits is skipped as
    "placeholder-only-change". Optional and off by default, so the MCP
    review_email tool, which shares this function, behaves as before.
  */
  isSkippedWhenNothingToReview?: boolean;
  services: PersonaReviewServices;
}): Promise<PersonaReviewResult> {
  const convex = services.convex;

  /*
    THE DOCUMENT IS FETCHED FIRST, before anything is decided about this run,
    because the row is what decides. `isDemo` is a spend authority
    (lib/demo/mock-authority.ts): /demo is a public link, and if the mock it
    depends on were requested by the client — which is all stage 1 could do —
    then stripping one header off the request would spend the deployment's
    shared Gemini quota through a URL published for strangers.
  */
  /*
    COSTING NOTHING EXTRA, deliberately. This route already had to read the
    document to build the outline, so the forced-mock verdict rides on a fetch
    that was happening anyway — no second round trip, no new query. That is
    also why the fetch moved ABOVE the credit charge rather than the flag
    being looked up separately below it.
  */
  const document = await convex.query(api.documents.getDocumentByKey, {
    documentKey,
  });
  if (document === null) {
    return { kind: "failed", status: 404, message: "That document does not exist." };
  }
  const isDemoDocument = document.isDemo === true;

  /*
    NOTHING TO REVIEW (lib/personas/reviewable-content.ts). Decided before the
    credit charge, so a "Check now" on an empty draft costs nothing, and
    before any presence write, so no avatar starts "reading" placeholders.
  */
  let reviewedContent: ReviewableContent | null = null;
  if (isSkippedWhenNothingToReview) {
    const verdict = getReviewSkipReason({
      doc: document.doc as EmailDocument,
      previous: isManualSweep ? null : getRunState(documentKey).lastReviewedContent,
    });
    if (verdict.reason !== null) {
      return { kind: "skipped", reason: verdict.reason };
    }
    reviewedContent = verdict.content;
  }

  const isMockRun =
    selectIsMockForced({
      isDemoDocument,
      isMockRequestedByClient,
    }) || !process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  /*
    AI ALLOWANCE (convex/authCredits.ts). Only a MANUAL sweep costs a credit:
    a human clicked, so they asked for this. The ambient trigger fires off the
    op log without anyone asking, and charging a person for work they did not
    request would make their balance unpredictable and punish them for
    editing. The ambient path is throttled instead by the per-persona cooldown
    and the server backstops below — a cooldown throttles the system, a credit
    throttles a person.
  */
  /*
    Resolved BEFORE the charge, not at the model call: a run that will spend no
    provider quota must not bill a person for work nobody paid for — that would
    empty a demo visitor's whole allowance on a scripted run, or charge on a
    deployment with no API key configured at all. `chargeCreditForRequest`
    already short-circuits on that flag; this route simply was not telling it.
    A demo document therefore never spends a credit, whether or not its client
    remembered to ask for the mock.
  */
  /*
    THE CHARGE READS A NARROWER FLAG THAN THE MODEL CALL DOES, and the gap
    between the two flags is the whole point of there being two. `isMockRun`
    above folds in `x-flock-mock: 1` (MOCK_MODEL_HEADER) — a header the CLIENT
    chooses to send. The exemption below folds in only what the SERVER
    established for itself: the document row said `isDemo`, or this deployment
    has no GOOGLE_GENERATIVE_AI_API_KEY at all. Those are the two runs the
    server can vouch for as free; a header is not one of them.
  */
  /*
    It matters here more than anywhere else on this route because a manual
    sweep has deliberately given up the other backstops: it skips the server
    cooldown and the outline-unchanged skip below, on the grounds that
    explicit human intent deserves a fresh verdict. The credit is then the
    ONLY throttle left standing, and a client must not be able to talk its way
    out of the only throttle a manual sweep has — sending one header would
    otherwise strip every limit on the route at once, and the writes a sweep
    makes (findings rows, presence churn, invocations) are real whether or not
    a model was called.
  */
  /*
    The header keeps its real meaning everywhere else (see the model call and
    the run's log line): a caller who sends it still gets the deterministic
    mock and no Gemini call. It just pays a credit for the run it asked for.
  */
  const isFreeRunTheServerVouchesFor = selectIsFreeReview({ isDemoDocument });
  if (isManualSweep) {
    const charge = await services.chargeCredit({ isMockRun: isFreeRunTheServerVouchesFor });
    if (!charge.isAllowed) {
      return { kind: "failed", status: 429, message: charge.message };
    }
  }

  /*
    CAPABILITY ENFORCEMENT (proposal §4.6): only registry rows run, and only
    advisory ones — which is every row the v0 schema can hold. This filter is
    the guard that stays when v1 widens capabilityMode.
  */
  const personas = (
    await convex.query(api.personas.getPersonasBySlugs, { slugs: [...personaSlugs] })
  ).filter((persona): persona is PersonaRow => persona.capabilityMode === "advisory");
  if (personas.length === 0) {
    return { kind: "failed", status: 400, message: "No known advisory personas were requested." };
  }

  const doc = document.doc as EmailDocument;
  /*
    Depth "full": every explicitly-set property as key=value. The default
    "blocks" depth omits styling props (a button line is just label+href),
    which would blind the Styling Recommender AND make the outline-unchanged
    skip treat pure styling edits as no-ops. Still compact (~1 line/block).
  */
  /*
    maxTextChars is raised well past the outline default (60) because the
    personas may now propose COPY REWRITES, and a reviewer that can read the
    first 60 characters of a paragraph cannot honestly rewrite it — it would
    be rewriting around an ellipsis. Cost is bounded and small: a few hundred
    extra characters on the handful of text blocks in an email, paid once per
    run, in the fresh-tokens-last position that was never cacheable anyway.
  */
  const outline = generateDocumentOutline({
    doc,
    options: { depth: "full", maxTextChars: PERSONA_OUTLINE_MAX_TEXT_CHARS },
  });
  const enabledKey = personas.map((persona) => persona.slug).join(",");
  const runKey = `${enabledKey}\n${outline}`;

  /*
    Server-side budget backstops (the client gates per-persona cooldowns).
  */
  const runState = getRunState(documentKey);
  const now = Date.now();
  if (runState.isRunInFlight) {
    return { kind: "skipped", reason: "run-in-flight" };
  }
  /*
    A manual sweep (explicit human intent) skips the budget backstops that
    exist to tame the AMBIENT trigger; the in-flight guard above still holds.
  */
  if (!isManualSweep) {
    if (now - runState.lastRunStartedAtMs < MIN_RUN_INTERVAL_MS) {
      return { kind: "skipped", reason: "server-cooldown" };
    }
    if (runState.lastRunKey === runKey) {
      return { kind: "skipped", reason: "outline-unchanged" };
    }
  }
  runState.isRunInFlight = true;
  /*
    Remembered so a FAILED run can hand its cooldown back: the server
    cooldown is stamped here, at the start, so a burst cannot double-spend,
    and undone in the catch below so a failure retries on the next edit
    instead of waiting out a window it never used.
  */
  const previousRunStartedAtMs = runState.lastRunStartedAtMs;
  runState.lastRunStartedAtMs = now;
  /*
    One id for this sweep — shared by the model-call record, any failure
    record, and the budget ledger line below.
  */
  const traceId = createTraceId();

  /*
    THE SHARED MODEL BUDGET (lib/model-budget.ts). Real runs only: a mock
    spends nothing. Reserved BEFORE any presence write so a skipped run
    never flickers the avatars. Agents are lower priority than chat: the
    bucket refuses them while it is down to chat's reserve, and refuses a
    second ambient run on the same email inside a minute.
  */
  if (!isMockRun) {
    const budget = await reserveModelBudget({
      priority: "agent",
      documentId: document.documentId,
      isManual: isManualSweep,
    });
    if (!budget.isAllowed) {
      runState.isRunInFlight = false;
      runState.lastRunStartedAtMs = previousRunStartedAtMs;
      logRecord({
        tag: "flock.personas.skipped",
        traceId,
        reason: budget.reason,
        retryAfterMs: budget.retryAfterMs,
        isManualSweep,
        personaSlugs: personas.map((persona) => persona.slug),
      });
      if (!isManualSweep) {
        return { kind: "skipped", reason: budget.reason };
      }
      /*
        A person clicked and nothing will happen: that is a failure they
        should see, with Try again, not a silent skip.
      */
      const failure = describePersonaRunFailure({ kind: "budget" });
      await convex
        .mutation(api.personaRuns.recordPersonaRunFailures, {
          documentId: document.documentId,
          personaSlugs: personas.map((persona) => persona.slug),
          reason: failure.reason,
          message: failure.message,
        })
        .catch(() => undefined);
      return { kind: "failed", status: 503, message: failure.message };
    }
  }

  const presenceDocumentId = document.documentId;
  async function setStatusForAll(
    status: "idle" | "reading" | "thinking",
    { staggerMaxMs = 0 }: { staggerMaxMs?: number } = {},
  ): Promise<void> {
    await Promise.all(
      personas.map(async (persona) => {
        /*
          Per-persona random offset on the transition write (see the
          READING/THINKING_STAGGER constants): the personas stop flipping
          states in lockstep, and because the offset rides the presence
          WRITE, every collaborator sees the same de-synced edges.
        */
        if (staggerMaxMs > 0) {
          await sleep(Math.random() * staggerMaxMs);
        }
        await convex.mutation(api.personas.setPersonaStatus, {
          documentId: presenceDocumentId,
          slug: persona.slug,
          status,
        });
      }),
    );
  }

  try {
    /*
      Status choreography: reading (context assembly) → thinking (call in
      flight) → idle. Transition-only presence writes (§3.5), with random
      per-persona stagger so the personas never move in lockstep.
    */
    await setStatusForAll("reading", { staggerMaxMs: READING_STAGGER_MAX_MS });

    /*
      Persisted-findings maintenance (the real "reading" work): mark open
      rows whose target blocks drifted since they were recorded "outdated"
      (kept as history under Earlier, out of every open feed, and free to be
      raised again), and keep the fresh ones as dedup context (§5.6b).
    */
    const openFindingRows = await convex.query(api.personaFindings.listOpenFindings, {
      documentId: document.documentId,
    });
    const staleFindingIds = openFindingRows
      .filter((row) => isFindingStale({ doc, row }))
      .map((row) => row.findingId);
    if (staleFindingIds.length > 0) {
      await convex.mutation(api.personaFindings.pruneStaleFindings, {
        documentId: document.documentId,
        findingIds: staleFindingIds,
      });
    }
    const openFindingsContext = buildOpenFindingsContext(
      openFindingRows.filter((row) => !staleFindingIds.includes(row.findingId)),
    );

    await sleep(READING_BEAT_MS);

    /*
      Cache-ordered prompt (§3.4): [shared static ‖ persona layer] as the
      system message — stable per enabled set — and ALL per-request content
      (outline, trigger) in the user message, always last.
    */
    const personaLayer = personas
      .map((persona) => `## Persona: ${persona.name} (slug: ${persona.slug})\n\n${persona.personaMarkdown}`)
      .join("\n\n");
    const system = [PERSONA_CONDUCT_STATIC, personaLayer].join("\n\n");
    const brandNotesBlock = await readBrandNotesBlock({ convex, canvasId: document.canvasId });
    const prompt = [
      brandNotesBlock,
      "Current document outline:",
      "```",
      outline,
      "```",
      triggerSummary !== undefined ? `What just happened: ${triggerSummary}` : null,
      openFindingsContext,
      "Review the document as each persona and return your findings.",
    ]
      .filter((part): part is string => part !== null)
      .join("\n\n");

    await setStatusForAll("thinking", { staggerMaxMs: THINKING_STAGGER_MAX_MS });
    /*
      The chat route's mock convention (resolved at the top of the handler,
      because the credit charge depends on it): `x-flock-mock: 1` forces the
      deterministic mock, and an absent key falls back to it — the whole
      downstream pipeline (dry-run, persistence, statuses) stays real.
    */
    const telemetryContext: ModelTelemetryContext = {
      operation: "personas.review",
      traceId,
      isMock: isMockRun,
      sessionHash: services.sessionHash,
    };
    let object: { findings: RunnerOutputFinding[] };
    let mockFindingSource: string | null = null;
    let usage: unknown;
    if (isMockRun) {
      await sleep(MOCK_THINKING_BEAT_MS); /* a visible thinking beat to watch */
      const mock = buildMockRunnerOutput({ doc, personas });
      object = { findings: mock.findings };
      mockFindingSource = mock.findingSource;
    } else {
      /*
        Provider overload ("high demand", 5xx) gets up to two short,
        jittered retries (transient-retry.ts); everything else fails at once.
      */
      const generated = await withTransientRetry({
        attempt: () =>
          generateObject({
            model: google(PERSONA_MODEL_ID),
            schema: runnerOutputSchema,
            system,
            prompt,
            abortSignal: AbortSignal.timeout(GENERATION_TIMEOUT_MS),
            telemetry: modelTelemetryFor(telemetryContext),
            /*
              No SDK retries. Its default retries twice and counts a 429 as
              retryable, which made one agent run cost up to three calls of
              the shared quota exactly when it had run out. Only the
              transient-overload retry above applies.
            */
            maxRetries: 0,
          }),
        onRetry: ({ attemptIndex, delayMs, error }) => {
          const summary = summarizeError(error);
          logRecord({
            tag: "flock.personas.retry",
            traceId,
            model: PERSONA_MODEL_ID,
            attempt: attemptIndex + 1,
            delayMs,
            errorCode: summary.code,
            statusCode: summary.statusCode,
            message: summary.message,
          });
        },
      });
      object = generated.object;
      usage = generated.usage;
    }

    /*
      Drop, downgrade and cap in one pure pass (normalize-findings.ts); every
      finding that does not survive intact is logged with its reason. The
      demo fixture goes through the identical path and gets no special trust.
    */
    const normalized = normalizeRunnerFindings({ findings: object.findings, doc, personas });
    const findings = normalized.findings;
    logFindingOutcomes({ outcomes: normalized.outcomes, traceId });

    runState.lastRunKey = runKey;
    if (reviewedContent !== null) {
      runState.lastReviewedContent = reviewedContent;
    }

    /*
      Success: any earlier failure note for these agents on this email is
      no longer true.
    */
    await convex
      .mutation(api.personaRuns.clearPersonaRunFailures, {
        documentId: document.documentId,
        personaSlugs: personas.map((persona) => persona.slug),
      })
      .catch(() => undefined);

    /*
      PERSIST the surviving findings (cross-tab/collab visibility — the
      clients' reactive listOpenFindings query does the rest). Snapshots are
      taken from THIS run's `doc` — the exact doc the ops were dry-run
      against — and cover the ops' blocks as well as the finding's declared
      targets, so any drift that could invalidate the ops reads as stale.
    */
    if (findings.length > 0) {
      await convex.mutation(api.personaFindings.recordFindings, {
        documentId: document.documentId,
        findings: findings.map((finding) => {
          const snapshotBlockIds = new Set(finding.targetBlockIds);
          for (const op of finding.ops) {
            if ("blockId" in op && typeof op.blockId === "string") {
              snapshotBlockIds.add(op.blockId);
            }
          }
          return {
            personaSlug: finding.personaSlug,
            personaName: finding.personaName,
            personaColor: finding.personaColor,
            patternKey: buildFindingPatternKey({
              personaSlug: finding.personaSlug,
              targetBlockIds: finding.targetBlockIds,
            }),
            title: finding.title,
            description: finding.description,
            targetBlockNames: finding.targetBlockNames,
            targetBlockIds: finding.targetBlockIds,
            ops: finding.ops,
            ...(finding.suggestedPrompt !== undefined
              ? { suggestedPrompt: finding.suggestedPrompt }
              : {}),
            targetSnapshots: Object.fromEntries(
              [...snapshotBlockIds].map((blockId) => [
                blockId,
                stableStringify(doc[blockId as keyof EmailDocument]),
              ]),
            ),
          };
        }),
      });
    }

    /*
      Back to idle; each persona's block-presence chrome points at its top
      finding's first target block (BlockPresenceIndicator lights up free).
    */
    await Promise.all(
      personas.map((persona) => {
        const topFinding = findings.find((finding) => finding.personaSlug === persona.slug);
        return convex.mutation(api.personas.setPersonaStatus, {
          documentId: document.documentId,
          slug: persona.slug,
          status: "idle",
          ...(topFinding !== undefined
            ? { selectedBlockId: topFinding.targetBlockIds[0]! }
            : {}),
        });
      }),
    );

    /*
      The budget ledger line (plan §4.4 cost-logging convention). THE LOG
      STAYS BLUNT ABOUT THE MOCK even though the visitor-facing surfaces no
      longer are: `isMock`, `isDemoDocument` and `findingSource` are how an
      operator tells a scripted run from a real one after the fact, and the
      whole point of moving the disclosure to /demo's exit was to stop
      shouting at the visitor — not to stop recording.
    */
    logRecord({
      tag: "flock.personas.request",
      traceId,
      model: PERSONA_MODEL_ID,
      isMock: isMockRun,
      isDemoDocument,
      ...(mockFindingSource !== null ? { findingSource: mockFindingSource, mockNote: MOCK_RUN_LOG_NOTE } : {}),
      droppedFindingCount: normalized.outcomes.filter((outcome) => outcome.kind === "dropped").length,
      downgradedFindingCount: normalized.outcomes.filter((outcome) => outcome.kind === "downgraded").length,
      personaSlugs: personas.map((persona) => persona.slug),
      findingCount: findings.length,
      usage,
    });

    /*
      The same model verdict the log line above carries, on the wire — see
      MODEL_RESPONSE_HEADER. Only the success response names a model, because
      it is the only one that ran (or deliberately did not run) one.
    */
    return {
      kind: "reviewed",
      documentId: document.documentId,
      personas,
      findings,
      usage,
      isMockRun,
      modelId: isMockRun ? MOCK_MODEL_ID : PERSONA_MODEL_ID,
    };
  } catch (error) {
    const summary = summarizeError(error);
    logFailure({
      tag: "flock.personas.failed",
      traceId,
      model: PERSONA_MODEL_ID,
      errorCode: summary.code,
      errorName: summary.name,
      statusCode: summary.statusCode,
      message: summary.message,
    });
    /*
      Hand back the server cooldown (see previousRunStartedAtMs) so the next
      edit can retry, then record the failure where every tab can see it.
    */
    runState.lastRunStartedAtMs = previousRunStartedAtMs;
    const failure = describePersonaRunFailure({
      kind: "error",
      errorCode: summary.code,
      isProviderOverloaded: isTransientProviderError(error),
    });
    await Promise.all([
      setStatusForAll("idle").catch(() => undefined),
      convex
        .mutation(api.personaRuns.recordPersonaRunFailures, {
          documentId: document.documentId,
          personaSlugs: personas.map((persona) => persona.slug),
          reason: failure.reason,
          message: failure.message,
        })
        .catch(() => undefined),
    ]);
    return { kind: "failed", status: 502, message: failure.message };
  } finally {
    runState.isRunInFlight = false;
  }
}
