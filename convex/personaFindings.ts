import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";

/*
  Multi-agent canvas v1 — persisted advisory persona findings (proposal §3.6
  client-merge sketch, §5.6). The /api/personas runner RECORDS findings here
  after its batched analysis call; every tab of every collaborator reads the
  open rows reactively (listOpenFindings) and surfaces them as
  source:"analysis" suggestion cards; dismiss/apply flip the row's status so
  ALL tabs converge. See the schema doc comment for the full shape
  invariants (unvalidated ops JSON, staleness snapshots, the lifecycle).

  ADVISORY invariant restated: nothing in this module dispatches operations.
  A finding's ops reach the document ONLY when a human clicks Apply in the
  suggestions UI, which goes through the store's normal dispatch →
  documents.applyOperations (or agentText.applyAgentTextEdit, the routing an
  agent-authored `updateText` already takes, so a persona's copy rewrite
  merges into the block's live sync doc like any other agent text edit) with
  `persona:<slug>` provenance — the single history spine. markFindingApplied
  merely records that it happened.
*/

/*
  Upper bound on open findings returned/held per document (demo scale).
*/
const MAX_OPEN_FINDINGS_PER_DOCUMENT = 24;

/*
  Sanity cap on findings one recordFindings call may carry (route caps at 4/run).
*/
const MAX_FINDINGS_PER_RECORD = 12;

/*
  Upper bound on OUTDATED rows kept per document. Outdated rows are history
  only (the Agents panel's Earlier list, the hover card), and every pass can
  outdate a few, so the oldest beyond this are deleted as new ones arrive.
*/
const MAX_OUTDATED_FINDINGS_PER_DOCUMENT = 24;

/*
  "outdated": the finding's blocks changed after the agent checked, so its
  ops no longer apply. Set by the runner's stale sweep (pruneStaleFindings)
  or by a client that saw the drift first (markFindingOutdated). Unlike
  "dismissed" it does NOT block re-raising the same patternKey.
*/
const findingStatusValidator = v.union(
  v.literal("open"),
  v.literal("dismissed"),
  v.literal("applied"),
  v.literal("outdated"),
);

/*
  The recordable payload — exactly what the runner composes per finding.
*/
const findingInputValidator = v.object({
  personaSlug: v.string(),
  personaName: v.string(),
  personaColor: v.string(),
  patternKey: v.string(),
  title: v.string(),
  description: v.string(),
  targetBlockNames: v.array(v.string()),
  targetBlockIds: v.array(v.string()),
  /*
    Dry-run-validated ops JSON (runtime guard: email-sdk Zod, in the route).
  */
  ops: v.array(v.any()),
  /*
    Main-agent handoff prompt (op-less findings only — see the schema note).
  */
  suggestedPrompt: v.optional(v.string()),
  /*
    blockId → stableStringify(block) from the doc the ops were validated against.
  */
  targetSnapshots: v.record(v.string(), v.string()),
});

const findingPayloadValidator = v.object({
  findingId: v.id("personaFindings"),
  personaSlug: v.string(),
  personaName: v.string(),
  personaColor: v.string(),
  patternKey: v.string(),
  title: v.string(),
  description: v.string(),
  targetBlockNames: v.array(v.string()),
  targetBlockIds: v.array(v.string()),
  ops: v.array(v.any()),
  suggestedPrompt: v.optional(v.string()),
  targetSnapshots: v.record(v.string(), v.string()),
  createdAtMs: v.number(),
});

function toFindingPayload(row: Doc<"personaFindings">) {
  return {
    findingId: row._id,
    personaSlug: row.personaSlug,
    personaName: row.personaName,
    personaColor: row.personaColor,
    patternKey: row.patternKey,
    title: row.title,
    description: row.description,
    targetBlockNames: row.targetBlockNames,
    targetBlockIds: row.targetBlockIds,
    ops: row.ops,
    ...(row.suggestedPrompt !== undefined ? { suggestedPrompt: row.suggestedPrompt } : {}),
    targetSnapshots: row.targetSnapshots,
    createdAtMs: row.createdAtMs,
  };
}

async function assertLiveDocument(
  ctx: MutationCtx,
  documentId: Id<"documents">,
): Promise<void> {
  const document = await ctx.db.get(documentId);
  if (document === null) {
    throw new Error(`Document ${documentId} does not exist.`);
  }
}

/*
  The reactive card feed: every OPEN finding for a document, newest first.
  Clients derive the visible card set from this (their own local staleness
  filter + the ≤3-visible cap); the runner reads it to prune stale rows and
  assemble its §5.6b dedup context.
*/
export const listOpenFindings = query({
  args: { documentId: v.id("documents") },
  returns: v.array(findingPayloadValidator),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("personaFindings")
      .withIndex("by_documentId_and_status", (q) =>
        q.eq("documentId", args.documentId).eq("status", "open"),
      )
      .take(MAX_OPEN_FINDINGS_PER_DOCUMENT);
    return rows.sort((a, b) => b.createdAtMs - a.createdAtMs).map(toFindingPayload);
  },
});

/*
  Upper bound on history rows returned (recommendations modal, demo scale).
*/
const MAX_HISTORY_FINDINGS = 100;

const findingHistoryPayloadValidator = v.object({
  findingId: v.id("personaFindings"),
  personaSlug: v.string(),
  personaName: v.string(),
  personaColor: v.string(),
  title: v.string(),
  description: v.string(),
  targetBlockNames: v.array(v.string()),
  status: findingStatusValidator,
  /*
    True when the finding carries ops a human can apply (else informational).
  */
  isActionable: v.boolean(),
  /*
    Handoff prompt for op-less rows ("Ask in chat" in the modal).
  */
  suggestedPrompt: v.optional(v.string()),
  createdAtMs: v.number(),
});

/*
  The recommendations-history feed: EVERY finding for a document — open,
  dismissed, applied and outdated — newest first, bounded. Backs the
  Agents panel's Earlier list and the facepile hover card. Rows are
  trimmed to display fields only: no ops JSON or snapshots ride along (the
  modal's per-item actions go through the same dismiss/apply mutations the
  cards use, keyed by findingId).
*/
export const listFindingsForDocument = query({
  args: { documentId: v.id("documents") },
  returns: v.array(findingHistoryPayloadValidator),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("personaFindings")
      .withIndex("by_documentId", (q) => q.eq("documentId", args.documentId))
      .order("desc")
      .take(MAX_HISTORY_FINDINGS);
    return rows
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map((row) => ({
        findingId: row._id,
        personaSlug: row.personaSlug,
        personaName: row.personaName,
        personaColor: row.personaColor,
        title: row.title,
        description: row.description,
        targetBlockNames: row.targetBlockNames,
        status: row.status,
        isActionable: row.ops.length > 0,
        ...(row.suggestedPrompt !== undefined ? { suggestedPrompt: row.suggestedPrompt } : {}),
        createdAtMs: row.createdAtMs,
      }));
  },
});

/*
  Record one runner pass's findings. Dedup rules (§5.6):
  - a DISMISSED row with the same patternKey wins — the finding is skipped
    (server-side twin of the client's localStorage dismissal keys);
  - an OPEN row with the same patternKey is REPLACED in place (the new pass
    re-affirmed the finding against the current doc — fresher copy, fresher
    snapshots), keeping the row id stable for any tab currently showing it;
  - otherwise insert, bounded by MAX_OPEN_FINDINGS_PER_DOCUMENT.
  An APPLIED row never blocks re-recording: the doc changed when it was
  applied, so a same-key finding is presumptively about the new state.
  Neither does an OUTDATED row: its blocks changed under it, so if the issue
  is still there the agent may raise it again (as a NEW open row; the
  outdated one stays as history).
*/
export const recordFindings = mutation({
  args: {
    documentId: v.id("documents"),
    findings: v.array(findingInputValidator),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await assertLiveDocument(ctx, args.documentId);
    const existing = await ctx.db
      .query("personaFindings")
      .withIndex("by_documentId", (q) => q.eq("documentId", args.documentId))
      .collect();
    const dismissedPatternKeys = new Set(
      existing.filter((row) => row.status === "dismissed").map((row) => row.patternKey),
    );
    const openByPatternKey = new Map(
      existing.filter((row) => row.status === "open").map((row) => [row.patternKey, row]),
    );
    let openCount = openByPatternKey.size;
    const nowMs = Date.now();
    for (const finding of args.findings.slice(0, MAX_FINDINGS_PER_RECORD)) {
      if (dismissedPatternKeys.has(finding.patternKey)) {
        continue;
      }
      const openMatch = openByPatternKey.get(finding.patternKey);
      if (openMatch !== undefined) {
        await ctx.db.patch(openMatch._id, {
          ...finding,
          /*
            Replace-in-place must REPLACE optionals too: patching undefined
            clears the field, so a fresh copy without a handoff prompt (e.g.
            it now carries ops) can't inherit the old row's stale prompt.
          */
          suggestedPrompt: finding.suggestedPrompt,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        });
        continue;
      }
      if (openCount >= MAX_OPEN_FINDINGS_PER_DOCUMENT) {
        continue;
      }
      await ctx.db.insert("personaFindings", {
        documentId: args.documentId,
        ...finding,
        status: "open",
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
      openCount += 1;
    }
    return null;
  },
});

/*
  open → outdated, stamped. Only an OPEN row moves: applied and dismissed
  are human decisions and always win, and an already-outdated row is left
  as it is (idempotent). Returns whether the row changed.
*/
async function markRowOutdated(
  ctx: MutationCtx,
  row: Doc<"personaFindings">,
  nowMs: number,
): Promise<boolean> {
  if (row.status !== "open") {
    return false;
  }
  await ctx.db.patch(row._id, { status: "outdated", outdatedAtMs: nowMs, updatedAtMs: nowMs });
  return true;
}

/*
  Retention: keep the newest MAX_OUTDATED_FINDINGS_PER_DOCUMENT outdated
  rows of a document and delete the rest. Bounded read: each caller adds at
  most MAX_OPEN_FINDINGS_PER_DOCUMENT rows before trimming.
*/
async function trimOutdatedFindings(
  ctx: MutationCtx,
  documentId: Id<"documents">,
): Promise<void> {
  const outdatedRows = await ctx.db
    .query("personaFindings")
    .withIndex("by_documentId_and_status", (q) =>
      q.eq("documentId", documentId).eq("status", "outdated"),
    )
    .order("desc")
    .take(MAX_OUTDATED_FINDINGS_PER_DOCUMENT + MAX_OPEN_FINDINGS_PER_DOCUMENT);
  for (const row of outdatedRows.slice(MAX_OUTDATED_FINDINGS_PER_DOCUMENT)) {
    await ctx.db.delete(row._id);
  }
}

/*
  The runner's stale sweep: OPEN rows whose target-block snapshot drifted
  become "outdated" (kept as history, out of every open feed). The name is
  kept from when this deleted them. Rows that were dismissed/applied since
  the runner read them are left untouched: status transitions outrank a
  stale sweep.
*/
export const pruneStaleFindings = mutation({
  args: {
    documentId: v.id("documents"),
    findingIds: v.array(v.id("personaFindings")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const nowMs = Date.now();
    let hasChanged = false;
    for (const findingId of args.findingIds.slice(0, MAX_OPEN_FINDINGS_PER_DOCUMENT)) {
      const row = await ctx.db.get(findingId);
      if (row !== null && row.documentId === args.documentId) {
        hasChanged = (await markRowOutdated(ctx, row, nowMs)) || hasChanged;
      }
    }
    if (hasChanged) {
      await trimOutdatedFindings(ctx, args.documentId);
    }
    return null;
  },
});

/*
  A client saw a finding go outdated first (its blocks drifted in the
  rendered doc, or its ops failed the dry run at Apply), so every tab and
  the next reload agree without waiting for the runner's next pass. Only
  open → outdated (see markRowOutdated); idempotent. If another tab's apply
  or dismissal lands after this, those mutations still win (they accept an
  outdated row), so a client's staleness verdict can never erase a human
  decision.
*/
export const markFindingOutdated = mutation({
  args: { findingId: v.id("personaFindings") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.findingId);
    if (row !== null && (await markRowOutdated(ctx, row, Date.now()))) {
      await trimOutdatedFindings(ctx, row.documentId);
    }
    return null;
  },
});

/*
  A human dismissed the finding: it disappears from EVERY tab's open feed,
  and its patternKey blocks re-recording (see recordFindings). Idempotent —
  concurrent dismissals from two tabs both succeed quietly. An OUTDATED row
  can still be dismissed: another tab may have marked it outdated a moment
  before this human decision arrived, and the decision wins.
*/
export const dismissFinding = mutation({
  args: { findingId: v.id("personaFindings") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.findingId);
    if (row !== null && (row.status === "open" || row.status === "outdated")) {
      await ctx.db.patch(args.findingId, { status: "dismissed", updatedAtMs: Date.now() });
    }
    return null;
  },
});

/*
  A human applied the finding's ops (which went through the normal suggestions
  dispatch path — this mutation only RECORDS the outcome). `appliedBatchId`
  links to the op-log batch carrying the `persona:<slug>`-provenance ops.
  Idempotent; a row that was dismissed in the meantime is left as-is. An
  OUTDATED row still records the apply: the apply itself changes the
  finding's blocks, so another tab can see the drift and mark the row
  outdated before this lands. The apply really happened, so it wins.
*/
export const markFindingApplied = mutation({
  args: { findingId: v.id("personaFindings"), appliedBatchId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.findingId);
    if (row !== null && (row.status === "open" || row.status === "outdated")) {
      await ctx.db.patch(args.findingId, {
        status: "applied",
        appliedBatchId: args.appliedBatchId,
        updatedAtMs: Date.now(),
      });
    }
    return null;
  },
});

/*
  Referenced by the schema doc comment; keeps the status union in one place
  for future callers (e.g. a findings-history query).
*/
export { findingStatusValidator };
