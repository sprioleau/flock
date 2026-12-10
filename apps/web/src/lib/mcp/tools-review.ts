import "server-only";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  buildFindingPatternKey,
  isFindingStale,
  REVIEW_CREDIT_COST,
  runPersonaReview,
  selectIsFreeReview,
  type OpenFindingRow,
  type PersonaReviewServices,
} from "@/app/api/personas/run-review";
import { hashIdentifier } from "@/lib/observability/log";
import { DEFAULT_ENABLED_PERSONA_SLUGS } from "@/lib/personas/default-personas";
import { parsePersonaMarkdown } from "@/lib/personas/parse-persona-markdown";
import type { McpCaller } from "./caller";
import { McpToolError } from "./errors";
import { silentProgress, type ToolProgress } from "./progress";
import {
  createProgress,
  decodeCursor,
  errorResult,
  IDEMPOTENCY_KEY_DESCRIPTION,
  idempotencyKeySchema,
  pageRows,
  requireConfirmation,
  withIdempotency,
  type ConfirmationPreview,
  type RegisterTools,
} from "./tool-kit";
import { buildEditorUrl, loadOwnedDraft } from "./tools";

/*
  Review: Flock's personas (advisory agents such as Tone Police and the
  Styling Recommender) read a draft and leave findings, the cards the
  editor shows beside the email. A finding may carry concrete edits; the
  editor's Apply button dispatches them, and here the agent passes them to
  edit_email.

  review_email runs the review through runPersonaReview, the same code
  POST /api/personas runs for the editor's "Check now": one batched model
  call for every persona in the run, one credit for a manual review, the
  same findings table. Findings recorded here appear in the editor at once,
  and dismissing or applying one in either place shows in both.

  The persona and findings functions in Convex take no identity, so every
  documentId is first checked against the caller's own drafts
  (loadOwnedDraft) and a finding must belong to that draft.
*/

const MAX_PERSONAS_PER_REVIEW = 8;
const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 64;
/*
  What resolve_finding records as the applying batch. edit_email's batch id
  is not returned to the agent, so this marks the source instead.
*/
const MCP_APPLIED_BATCH_ID = "mcp:edit_email";

/*
  ---------------------------------------------------------------------------
  Personas
  ---------------------------------------------------------------------------
*/

export interface PersonaSummary {
  slug: string;
  name: string;
  description: string | null;
  isBuiltIn: boolean;
  isUserCreated: boolean;
  isDefault: boolean;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) {
    return names.join("");
  }
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/*
  The personas the caller's editor picker shows: the built-ins, with the
  caller's own copies in place of the ones they edited, then the personas
  they made.
*/
export async function listCallerPersonas(caller: McpCaller): Promise<PersonaSummary[]> {
  const rows = await caller.convex.query(api.personas.listPersonas, { sessionId: caller.sessionId });
  return rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    description: parsePersonaMarkdown(row.personaMarkdown).description,
    isBuiltIn: row.isBuiltIn !== false,
    isUserCreated: row.isUserCreated === true,
    isDefault: DEFAULT_ENABLED_PERSONA_SLUGS.includes(row.slug),
  }));
}

/*
  The personas a review runs: the ones named (each must be the caller's to
  use) or, when none are named, the editor's defaults.
*/
export async function resolveReviewPersonas({
  caller,
  personaSlugs,
}: {
  caller: McpCaller;
  personaSlugs: string[] | null;
}): Promise<PersonaSummary[]> {
  const available = await listCallerPersonas(caller);
  if (personaSlugs === null) {
    const defaults = available.filter((persona) => persona.isDefault);
    return defaults.length > 0 ? defaults : available.slice(0, MAX_PERSONAS_PER_REVIEW);
  }
  const unique = [...new Set(personaSlugs)];
  const unknown = unique.filter((slug) => !available.some((persona) => persona.slug === slug));
  if (unknown.length > 0) {
    throw new McpToolError(`No persona with slug ${joinNames(unknown.map((slug) => `"${slug}"`))}.`, {
      code: "INVALID_INPUT",
      next: "Call list_personas for the slugs you can use.",
    });
  }
  return available.filter((persona) => unique.includes(persona.slug));
}

/*
  ---------------------------------------------------------------------------
  Findings
  ---------------------------------------------------------------------------
*/

/*
  outdated: the finding's blocks changed after the persona checked, so its
  edits no longer apply. Closed like dismissed and applied, but the persona
  may raise the same issue again if it is still there.
*/
const findingStatusSchema = z.enum(["open", "dismissed", "applied", "outdated"]);

const findingOutputSchema = z.object({
  findingId: z.string(),
  personaSlug: z.string(),
  personaName: z.string(),
  status: findingStatusSchema,
  title: z.string(),
  description: z.string(),
  targetBlockNames: z.array(z.string()),
  targetBlockIds: z.array(z.string()).nullable(),
  isStale: z.boolean(),
  suggestedEdits: z.array(z.record(z.string(), z.unknown())).nullable(),
  suggestedPrompt: z.string().nullable(),
  createdAt: z.string(),
});

export type FindingView = z.infer<typeof findingOutputSchema>;

/*
  An open finding as an agent should see it. suggestedEdits are edit_email
  edits (updateBlockProperties and updateText) that were dry-run against
  the draft when the review ran; once any block they touch has changed the
  finding is stale and its edits are withheld, as the editor hides it.
*/
function toOpenFindingView({ row, isStale }: { row: OpenFindingRow; isStale: boolean }): FindingView {
  return {
    findingId: row.findingId,
    personaSlug: row.personaSlug,
    personaName: row.personaName,
    status: "open",
    title: row.title,
    description: row.description,
    targetBlockNames: row.targetBlockNames,
    targetBlockIds: row.targetBlockIds,
    isStale,
    suggestedEdits: !isStale && row.ops.length > 0 ? (row.ops as Record<string, unknown>[]) : null,
    suggestedPrompt: row.suggestedPrompt ?? null,
    createdAt: new Date(row.createdAtMs).toISOString(),
  };
}

function describeFinding(finding: FindingView): string {
  const lines = [
    `- [${finding.status}${finding.isStale ? ", stale" : ""}] ${finding.title} (findingId ${finding.findingId})`,
    `  ${finding.description}`,
  ];
  if (finding.targetBlockIds !== null && finding.targetBlockIds.length > 0) {
    lines.push(`  Blocks: ${finding.targetBlockIds.join(", ")}`);
  }
  if (finding.suggestedEdits !== null) {
    lines.push(`  Suggested edits for edit_email: ${JSON.stringify(finding.suggestedEdits)}`);
  } else if (finding.suggestedPrompt !== null && finding.status === "open") {
    lines.push(`  No ready edit. Suggested change: ${finding.suggestedPrompt}`);
  }
  return lines.join("\n");
}

const HOW_TO_APPLY =
  "To apply a finding, pass its suggestedEdits unchanged as the edits of edit_email, then call resolve_finding with action \"applied\". A finding without suggestedEdits is advice: make the change with edit_email yourself or call resolve_finding with action \"dismiss\".";

export async function listFindings({
  caller,
  documentId,
  status,
}: {
  caller: McpCaller;
  documentId: string;
  status: z.infer<typeof findingStatusSchema> | "all";
}): Promise<{ draft: Awaited<ReturnType<typeof loadOwnedDraft>>; findings: FindingView[] }> {
  const draft = await loadOwnedDraft(caller, documentId);
  const [history, openRows] = await Promise.all([
    caller.convex.query(api.personaFindings.listFindingsForDocument, { documentId: draft.documentId }),
    caller.convex.query(api.personaFindings.listOpenFindings, { documentId: draft.documentId }),
  ]);
  const openById = new Map(openRows.map((row) => [row.findingId as string, row]));
  const findings = history
    .filter((row) => status === "all" || row.status === status)
    .map((row): FindingView => {
      const openRow = openById.get(row.findingId);
      if (row.status === "open" && openRow !== undefined) {
        return toOpenFindingView({ row: openRow, isStale: isFindingStale({ doc: draft.doc, row: openRow }) });
      }
      return {
        findingId: row.findingId,
        personaSlug: row.personaSlug,
        personaName: row.personaName,
        status: row.status,
        title: row.title,
        description: row.description,
        targetBlockNames: row.targetBlockNames,
        targetBlockIds: null,
        isStale: row.status === "outdated",
        suggestedEdits: null,
        suggestedPrompt: row.suggestedPrompt ?? null,
        createdAt: new Date(row.createdAtMs).toISOString(),
      };
    });
  return { draft, findings };
}

export async function resolveFinding({
  caller,
  documentId,
  findingId,
  action,
}: {
  caller: McpCaller;
  documentId: string;
  findingId: string;
  action: "dismiss" | "applied";
}): Promise<{ previousStatus: z.infer<typeof findingStatusSchema>; status: z.infer<typeof findingStatusSchema>; title: string }> {
  const draft = await loadOwnedDraft(caller, documentId);
  const history = await caller.convex.query(api.personaFindings.listFindingsForDocument, {
    documentId: draft.documentId,
  });
  const row = history.find((candidate) => candidate.findingId === findingId);
  if (row === undefined) {
    throw new McpToolError(`No finding with id ${findingId} on this draft.`, {
      code: "NOT_FOUND",
      next: "Call list_findings with the draft's documentId for its finding ids.",
    });
  }
  if (row.status !== "open") {
    return { previousStatus: row.status, status: row.status, title: row.title };
  }
  const id = row.findingId as Id<"personaFindings">;
  if (action === "dismiss") {
    await caller.convex.mutation(api.personaFindings.dismissFinding, { findingId: id });
    return { previousStatus: "open", status: "dismissed", title: row.title };
  }
  await caller.convex.mutation(api.personaFindings.markFindingApplied, {
    findingId: id,
    appliedBatchId: MCP_APPLIED_BATCH_ID,
  });
  return { previousStatus: "open", status: "applied", title: row.title };
}

/*
  ---------------------------------------------------------------------------
  Reviewing
  ---------------------------------------------------------------------------
*/

export interface ReviewQuote {
  documentId: string;
  draftName: string;
  personas: PersonaSummary[];
  creditCost: number;
}

export async function quoteReview({
  caller,
  documentId,
  personaSlugs,
}: {
  caller: McpCaller;
  documentId: string;
  personaSlugs: string[] | null;
}): Promise<ReviewQuote> {
  const draft = await loadOwnedDraft(caller, documentId);
  const personas = await resolveReviewPersonas({ caller, personaSlugs });
  if (personas.length === 0) {
    throw new McpToolError("There are no personas to review with.", {
      code: "INVALID_INPUT",
      next: "Call list_personas, or create a persona in the Flock editor first.",
    });
  }
  const row = await caller.convex.query(api.documents.getDocumentByKey, { documentKey: documentId });
  const isFree = selectIsFreeReview({ isDemoDocument: row?.isDemo === true });
  return {
    documentId: draft.documentId,
    draftName: draft.name,
    personas,
    creditCost: isFree ? 0 : REVIEW_CREDIT_COST,
  };
}

function describeReviewQuote(quote: ReviewQuote): ConfirmationPreview {
  const names = joinNames(quote.personas.map((persona) => persona.name));
  return {
    description: `Review draft "${quote.draftName}" as ${names} for ${pluralize(quote.creditCost, "credit")}${quote.personas.length > 1 ? " (one model call for all of them)" : ""}.`,
    details: {
      documentId: quote.documentId,
      personaSlugs: quote.personas.map((persona) => persona.slug),
      totalCredits: quote.creditCost,
    },
  };
}

/*
  Who pays and how the run is labelled, for an MCP caller: the credit is
  spent with the caller's own verified token, the same Convex function the
  cookie path reaches. There is no owner override over MCP.
*/
export function createMcpReviewServices(
  caller: McpCaller,
  onCharge: (remaining: number | null) => void = () => undefined,
): PersonaReviewServices {
  return {
    convex: caller.convex,
    chargeCredit: async ({ isMockRun }) => {
      if (isMockRun) {
        return { isAllowed: true, isUnlimited: true, remaining: null, message: "" };
      }
      const result = await caller.convex.mutation(api.authCredits.spend, {
        sessionId: caller.sessionId,
        amount: REVIEW_CREDIT_COST,
      });
      const remaining = result.balance === null ? null : result.balance.remaining;
      onCharge(remaining);
      return {
        isAllowed: result.isAllowed,
        isUnlimited: false,
        remaining,
        message: result.isAllowed ? "" : `Not enough credits: a review costs ${REVIEW_CREDIT_COST}. They refill automatically.`,
      };
    },
    sessionHash: hashIdentifier(caller.userId),
  };
}

export interface PersonaFindings {
  slug: string;
  name: string;
  findings: Array<FindingView & { isNew: boolean }>;
}

export interface ReviewOutcome {
  documentId: string;
  personas: PersonaFindings[];
  newFindingCount: number;
  skippedAsDismissedCount: number;
  creditsCharged: number;
  remainingCredits: number | null;
}

function toReviewError(result: { kind: "skipped"; reason: string } | { kind: "failed"; status: number; message: string }): McpToolError {
  if (result.kind === "skipped") {
    return new McpToolError(
      result.reason === "run-in-flight"
        ? "A review is already running on this draft."
        : `The review was skipped (${result.reason}).`,
      { code: "CONFLICT", next: "Wait a few seconds, then call list_findings for its results." },
    );
  }
  if (result.status === 429) {
    return new McpToolError(result.message, { code: "INSUFFICIENT_CREDITS", next: "Wait for credits to refill, then try again." });
  }
  if (result.status === 503) {
    return new McpToolError(result.message, { code: "RATE_LIMITED", next: "Try review_email again in a minute." });
  }
  if (result.status === 404) {
    return new McpToolError(result.message, { code: "NOT_FOUND", next: "Call list_emails for your draft ids." });
  }
  if (result.status === 400) {
    return new McpToolError(result.message, { code: "INVALID_INPUT", next: "Call list_personas for the slugs you can use." });
  }
  return new McpToolError(result.message, { code: "UPSTREAM_FAILED", next: "Try review_email again." });
}

/*
  Runs the review. The caller has already shown the price and got a yes
  when it costs a credit (requireConfirmation in the tool), so this goes
  ahead, as an explicit request: like the editor's "Check now" it skips
  the ambient cooldowns and charges.
*/
export async function runReview({
  caller,
  quote,
  run = runPersonaReview,
  progress = silentProgress,
}: {
  caller: McpCaller;
  quote: ReviewQuote;
  run?: typeof runPersonaReview;
  progress?: ToolProgress;
}): Promise<ReviewOutcome> {
  progress.setTotal(1 + quote.personas.length);
  let remainingCredits: number | null = null;
  let isCharged = false;
  const result = await progress.during(
    { step: "review.reviewing", values: { names: joinNames(quote.personas.map((persona) => persona.name)) } },
    () =>
      run({
        documentKey: quote.documentId,
        personaSlugs: quote.personas.map((persona) => persona.slug),
        triggerSummary: "An agent asked for a review of the whole email.",
        isManualSweep: true,
        isMockRequestedByClient: false,
        services: createMcpReviewServices(caller, (remaining) => {
          isCharged = true;
          remainingCredits = remaining;
        }),
      }),
  );
  if (result.kind !== "reviewed") {
    throw toReviewError(result);
  }

  /*
    The run returns what it found; the table holds what was kept (a finding
    the person dismissed before is not recorded again) with the ids
    resolve_finding needs. Earlier findings still open are part of the
    review too: the personas are told not to repeat them.
  */
  const draft = await loadOwnedDraft(caller, quote.documentId);
  const openRows = await caller.convex.query(api.personaFindings.listOpenFindings, {
    documentId: result.documentId,
  });
  const newPatternKeys = new Set(
    result.findings.map((finding) =>
      buildFindingPatternKey({ personaSlug: finding.personaSlug, targetBlockIds: finding.targetBlockIds }),
    ),
  );
  const recordedNewKeys = new Set<string>();
  const personas: PersonaFindings[] = [];
  for (const persona of quote.personas) {
    await progress.step("review.collecting", { name: persona.name });
    const findings = openRows
      .filter((row) => row.personaSlug === persona.slug)
      .map((row) => {
        const isNew = newPatternKeys.has(row.patternKey);
        if (isNew) {
          recordedNewKeys.add(row.patternKey);
        }
        return { ...toOpenFindingView({ row, isStale: isFindingStale({ doc: draft.doc, row }) }), isNew };
      })
      .filter((finding) => !finding.isStale);
    personas.push({ slug: persona.slug, name: persona.name, findings });
  }
  return {
    documentId: quote.documentId,
    personas,
    newFindingCount: recordedNewKeys.size,
    skippedAsDismissedCount: newPatternKeys.size - recordedNewKeys.size,
    creditsCharged: isCharged ? REVIEW_CREDIT_COST : 0,
    remainingCredits,
  };
}

function reviewResult({ outcome, origin }: { outcome: ReviewOutcome; origin: string }): CallToolResult {
  const findingCount = outcome.personas.reduce((total, persona) => total + persona.findings.length, 0);
  const summary = [
    `Reviewed as ${joinNames(outcome.personas.map((persona) => persona.name))}: ${pluralize(outcome.newFindingCount, "new finding")}${
      findingCount > outcome.newFindingCount ? `, ${findingCount - outcome.newFindingCount} still open from earlier` : ""
    }.`,
    outcome.skippedAsDismissedCount > 0 ? `${outcome.skippedAsDismissedCount} were dismissed before and not shown again.` : null,
    `Spent ${pluralize(outcome.creditsCharged, "credit")}${outcome.remainingCredits === null ? "" : `, ${outcome.remainingCredits} left`}.`,
  ]
    .filter((line) => line !== null)
    .join(" ");
  const editorUrl = buildEditorUrl({ origin, documentId: outcome.documentId });
  const sections = outcome.personas.map((persona) =>
    persona.findings.length === 0
      ? `${persona.name}: nothing to flag.`
      : `${persona.name}:\n${persona.findings.map(describeFinding).join("\n")}`,
  );
  return {
    content: [
      {
        type: "text",
        text: [summary, ...sections, findingCount > 0 ? HOW_TO_APPLY : null, `The findings also show in the editor: ${editorUrl}`]
          .filter((line) => line !== null)
          .join("\n\n"),
      },
    ],
    structuredContent: {
      summary,
      documentId: outcome.documentId,
      editorUrl,
      creditsCharged: outcome.creditsCharged,
      remainingCredits: outcome.remainingCredits,
      newFindingCount: outcome.newFindingCount,
      personas: outcome.personas,
      ...(findingCount > 0 ? { howToApply: HOW_TO_APPLY } : {}),
    },
  };
}

/*
  ---------------------------------------------------------------------------
  Registration
  ---------------------------------------------------------------------------
*/

export const listPersonasOutputSchema = z.object({
  summary: z.string(),
  personas: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      description: z.string().nullable(),
      isBuiltIn: z.boolean(),
      isUserCreated: z.boolean(),
      isDefault: z.boolean(),
    }),
  ),
  nextCursor: z.string().nullable(),
});

export const listFindingsOutputSchema = z.object({
  summary: z.string(),
  documentId: z.string(),
  findings: z.array(findingOutputSchema),
  nextCursor: z.string().nullable(),
});

const documentIdSchema = z.string().min(1).describe("The draft's id, from create_email_drafts or list_emails.");
const limitSchema = z
  .number()
  .int()
  .min(1)
  .max(MAX_LIST_LIMIT)
  .optional()
  .describe(`How many to return. Default ${DEFAULT_LIST_LIMIT}, at most ${MAX_LIST_LIMIT}.`);
const cursorSchema = z
  .string()
  .max(500)
  .optional()
  .describe("The nextCursor of the previous page, unchanged, with the same filters. Leave out for the first page.");

export const registerReviewTools: RegisterTools = ({ server, caller, origin }) => {
  server.registerTool(
    "list_personas",
    {
      title: "List review personas",
      description:
        "List the personas that can review a draft with review_email: Flock's built-ins (such as Tone Police and Styling Recommender) and any the person made or edited in the editor. isDefault marks the ones the editor turns on by default, which review_email uses when you name none.",
      inputSchema: z.object({ limit: limitSchema, cursor: cursorSchema }),
      outputSchema: listPersonasOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ limit, cursor }) => {
      try {
        const offset = decodeCursor({ tool: "list_personas", cursor, filters: {} });
        const personas = await listCallerPersonas(caller);
        const { page, nextCursor } = pageRows({ rows: personas, offset, limit: limit ?? DEFAULT_LIST_LIMIT, filters: {} });
        const summary = `${pluralize(personas.length, "persona")} can review your drafts.`;
        const lines = page.map(
          (persona) =>
            `- ${persona.name} (slug ${persona.slug})${persona.isDefault ? " [default]" : ""}${
              persona.description === null ? "" : `: ${persona.description}`
            }`,
        );
        return {
          content: [
            {
              type: "text",
              text: [summary, ...lines, nextCursor === null ? null : `More: pass cursor "${nextCursor}" for the next page.`]
                .filter((line) => line !== null)
                .join("\n"),
            },
          ],
          structuredContent: { summary, personas: page, nextCursor },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "review_email",
    {
      title: "Review an email with personas",
      description: [
        "Get the persona review the Flock editor shows beside a draft: each persona reads the whole email and returns at most two findings, grouped by persona, with the block ids they are about.",
        "Name personas with personaSlugs (from list_personas) or leave it out for the editor's defaults.",
        `A review costs ${pluralize(REVIEW_CREDIT_COST, "credit")} however many personas take part, and takes about 5 to 30 seconds. It takes two steps: the first call runs nothing and returns confirmation_required with the price and a confirmationId. Show it to the person, then call again with the same arguments and that confirmationId. A review that costs nothing starts at once.`,
        "Findings with suggestedEdits can be applied by passing those edits unchanged to edit_email, then calling resolve_finding with action \"applied\". Findings persist: list_findings reads them later.",
      ].join(" "),
      inputSchema: z.object({
        documentId: documentIdSchema,
        personaSlugs: z
          .array(z.string().min(1))
          .min(1)
          .max(MAX_PERSONAS_PER_REVIEW)
          .optional()
          .describe("Which personas review it. Default: the ones marked isDefault in list_personas."),
        confirmationId: z
          .string()
          .optional()
          .describe("The confirmationId from the first call, after the person agreed to the price."),
        idempotencyKey: idempotencyKeySchema.optional().describe(IDEMPOTENCY_KEY_DESCRIPTION),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ documentId, personaSlugs, confirmationId, idempotencyKey }, ctx) => {
      try {
        const quote = await quoteReview({ caller, documentId, personaSlugs: personaSlugs ?? null });
        const isPaid = quote.creditCost > 0;
        const confirmationArgs = { documentId, personaSlugs, idempotencyKey };
        /*
          The price preview is never stored under the idempotencyKey: only
          the confirmed review is, so the second call is not answered with
          the first call's quote.
        */
        if (isPaid && confirmationId === undefined) {
          const preview = await requireConfirmation({
            caller,
            tool: "review_email",
            args: confirmationArgs,
            confirmationId,
            describe: async () => describeReviewQuote(quote),
          });
          if (preview !== null) {
            return preview;
          }
        }
        return await withIdempotency({
          caller,
          tool: "review_email",
          key: idempotencyKey,
          run: async () => {
            try {
              if (isPaid) {
                const pending = await requireConfirmation({
                  caller,
                  tool: "review_email",
                  args: confirmationArgs,
                  confirmationId,
                  describe: async () => describeReviewQuote(quote),
                });
                if (pending !== null) {
                  return pending;
                }
              }
              const outcome = await runReview({ caller, quote, progress: createProgress(ctx) });
              return reviewResult({ outcome, origin });
            } catch (error) {
              return errorResult(error);
            }
          },
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "list_findings",
    {
      title: "List review findings",
      description: `List the persona findings on a draft, newest first, from review_email or from the editor's own checks. Default only open ones. Open findings that are still current carry suggestedEdits when the persona proposed a concrete change; a stale finding is about blocks that changed since and has no edits. An outdated finding went stale and was closed; the persona may raise it again on a later review if it still applies. ${HOW_TO_APPLY}`,
      inputSchema: z.object({
        documentId: documentIdSchema,
        status: z
          .enum(["open", "dismissed", "applied", "outdated", "all"])
          .optional()
          .describe("Which findings. Default open."),
        limit: limitSchema,
        cursor: cursorSchema,
      }),
      outputSchema: listFindingsOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ documentId, status, limit, cursor }) => {
      try {
        const filters = { documentId, status: status ?? "open" };
        const offset = decodeCursor({ tool: "list_findings", cursor, filters });
        const { draft, findings } = await listFindings({ caller, documentId, status: status ?? "open" });
        const { page, nextCursor } = pageRows({ rows: findings, offset, limit: limit ?? DEFAULT_LIST_LIMIT, filters });
        const label = filters.status === "all" ? "" : `${filters.status} `;
        const summary =
          findings.length === 0
            ? `Draft "${draft.name}" has no ${label}findings.`
            : `Draft "${draft.name}" has ${pluralize(findings.length, `${label}finding`)}.`;
        return {
          content: [
            {
              type: "text",
              text: [
                summary,
                ...page.map(describeFinding),
                page.some((finding) => finding.suggestedEdits !== null) ? HOW_TO_APPLY : null,
                nextCursor === null ? null : `More: pass cursor "${nextCursor}" for the next page.`,
              ]
                .filter((line) => line !== null)
                .join("\n"),
            },
          ],
          structuredContent: { summary, documentId: draft.documentId, findings: page, nextCursor },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  server.registerTool(
    "resolve_finding",
    {
      title: "Dismiss or mark a finding applied",
      description:
        "Close an open finding on a draft, in Flock and in the editor. dismiss: the person does not want it, and the persona will not raise it again. applied: you made the change (usually by passing its suggestedEdits to edit_email first); this only records it. A finding that is already closed (dismissed, applied or outdated) is left as it is.",
      inputSchema: z.object({
        documentId: documentIdSchema,
        findingId: z.string().min(1).describe("From review_email or list_findings."),
        action: z.enum(["dismiss", "applied"]),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ documentId, findingId, action }) => {
      try {
        const resolved = await resolveFinding({ caller, documentId, findingId, action });
        const summary =
          resolved.previousStatus === "open"
            ? `Marked "${resolved.title}" ${resolved.status}.`
            : `"${resolved.title}" was already ${resolved.status}; nothing changed.`;
        return {
          content: [{ type: "text", text: summary }],
          structuredContent: { summary, findingId, status: resolved.status, hasChanged: resolved.previousStatus === "open" },
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
