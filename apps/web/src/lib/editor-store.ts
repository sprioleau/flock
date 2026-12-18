import {
  applyOperation,
  applyOperations,
  dispatchStoredContentAction,
  emailActionRegistry,
  createEmptyDocument,
  expandComponentInstances,
  getExpandedBlockOrigins,
  type ActionContext,
  type BlockId,
  type DispatchContentActionResult,
  type EmailDocument,
  type Operation,
  type PreviewMode,
  type AddSectionDividerInput,
  type ScaffoldSectionInput,
  type StyleTextSpanInput,
} from "@flock/email-sdk";
import type { ConvexReactClient } from "convex/react";
import { createContext, useContext } from "react";
import { useStore, type StoreApi } from "zustand";
import { createStore } from "zustand/vanilla";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { toHistoryStepOutcome, type HistoryStepOutcome } from "./history-step-report";
import { reportRolledBackSave, type RolledBackSave } from "./rolled-back-save";
import { DEFAULT_DARK_MODE_CLIENT_ID, type DarkModeClientId } from "./email-dark-mode/clients";

/**
 * The Phase 4 document store — Convex is the source of truth; this store is
 * the instant-feedback layer over it.
 *
 * THE INVARIANT (docs/email-editor-phased-plan.md §7) still holds: every
 * document mutation flows through the SDK's action layer. `dispatch` remains
 * the ONLY mutation entry point — it applies the op LOCALLY first (zero
 * input-path latency: color drags and number bursts never wait on a network
 * round-trip), then forwards the settled op to Convex `applyOperations`.
 *
 * Sync model — "local overlay, server-rebased" (chosen over Convex
 * `.withOptimisticUpdate` because optimistic updates only run per MUTATION
 * call, and a color drag produces ~60 local applies per second but exactly
 * ONE Convex op per settled gesture; the input path must update the doc
 * without issuing a mutation at all):
 *
 * - `serverDoc`/`serverHeadVersion` mirror the reactive `getDocument` query
 *   (fed by StudioShell via {@link EditorState.applyServerSnapshot}).
 * - `doc` (what components render) = serverDoc + every pending local op
 *   replayed on top. Local dispatches update it in place; server snapshots
 *   rebase it.
 * - `pendingOps` is the outbound overlay: ops HELD during an open gesture
 *   (see {@link UNDO_COALESCE_WINDOW_MS}), ops in flight to Convex, and ops
 *   acked but not yet visible in the query snapshot. An op leaves the overlay
 *   only when the server snapshot's headVersion covers its acked version —
 *   so the rendered doc never regresses between ack and snapshot delivery.
 * - Ordering: Convex executes one client's mutations in submission order, and
 *   a held gesture is always flushed before any newer op (or an undo/redo/
 *   revert) is submitted, so the server log matches the local apply order.
 *
 * History — one spine, on the server: undo/redo call `history.undo`/`redo`
 * (per-session; the anonymous session id, which owns every op this browser
 * dispatches — including the agent's, see buildDispatchContext), and AI-batch revert
 * calls `history.revertBatch`. The old local undo/redo stacks are gone;
 * button enablement comes from the reactive `history.canUndoRedo` query.
 *
 * Drafts v2 — STORE-PER-DOCUMENT FACTORY (the "simultaneous editing needs
 * per-document editor-store instances" seam the frames redesign left open):
 * the store is no longer a module singleton. {@link createEditorStore} makes
 * an independent instance (own doc/overlay/selection/timers), and a
 * refcounted registry ({@link acquireEditorStore} / {@link releaseEditorStore})
 * caches one instance per documentId for the frame that mounts it. The
 * ACTIVE instance — the one bound to the authoritative ?doc= URL — is held
 * in a swappable holder; {@link useEditorStore} keeps its historical shape
 * (selector hook + getState/subscribe statics) by delegating to the nearest
 * {@link EditorStoreProvider} and falling back to the active instance, so
 * every existing consumer works unchanged whether it renders inside a
 * specific frame's subtree or in shell chrome (toolbar, chat, panels).
 */

/*
  Default provenance for ops produced by this UI's own controls.
*/
const LOCAL_ACTION_CONTEXT: Omit<ActionContext, "authorId"> = {
  caller: "frontend",
  author: "user",
};

/** Fallback session id before {@link EditorState.connectDocument} has run. */
const UNCONNECTED_AUTHOR_ID = "local";

/*
  The provenance one dispatch commits under.

  `authorId` is the DISPLAY author and callers override it freely — the chat
  panel stamps the chat id, the suggestion and persona surfaces stamp their
  own labels. `undoOwnerId` is a separate question: whose undo stack the op
  belongs to. Every op dispatched from this browser was asked for by the
  person sitting in front of it, so the connected session always owns it,
  and no provenance override can take it off their stack.

  `verifiedCaller` is a third question and this function answers it the only
  way a browser honestly can: it does not. The field is DROPPED off
  `provenance` rather than passed through, because `DispatchProvenance` is a
  `Partial<ActionContext>` and would otherwise let any client caller assert a
  verified identity for itself — the precise thing the field exists to make
  impossible. Verification is established server-side from a signed token
  (see api/chat/verified-caller.ts) and nowhere else.

  Dropping it also keeps it OFF THE WIRE. This context is passed straight
  through to Convex as a mutation argument, and Convex arg validators reject
  fields they do not declare, so a field that can reach this object is a field
  `applyContextValidator` must be taught about — and taught about in a deploy
  that lands BEFORE the frontend that sends it. Nothing here can produce one,
  so no validator changes and no deploy ordering.
*/
export function buildDispatchContext({
  sessionAuthorId,
  provenance,
}: {
  sessionAuthorId: string | null;
  provenance?: DispatchProvenance;
}): ActionContext {
  const ownerId = sessionAuthorId ?? UNCONNECTED_AUTHOR_ID;
  /*
    Deleted off a shallow copy rather than destructured away, so the field is
    removed by name in code a reader can see, and the caller's own object is
    left untouched.
  */
  const attribution: DispatchProvenance = { ...provenance };
  delete attribution.verifiedCaller;
  return {
    ...LOCAL_ACTION_CONTEXT,
    authorId: ownerId,
    ...attribution,
    undoOwnerId: ownerId,
  };
}

/**
 * Per-dispatch provenance overrides. The chat panel passes `{ caller: "tool",
 * author: "agent", authorId: <chat id>, batchId: <turn batch id>, threadId }`
 * so agent-applied ops land in Convex with agent authorship and one shared
 * batchId per assistant turn (the AI-batch revert affordance hangs off it).
 *
 * An `authorId` override changes ATTRIBUTION only. Undo ownership is stamped
 * by {@link buildDispatchContext} and always belongs to the connected session,
 * and a `verifiedCaller` is dropped there outright — a browser cannot verify
 * anyone, so it may not claim to.
 */
export type DispatchProvenance = Partial<ActionContext>;

export type Viewport = PreviewMode;

/*
  Gesture-settling window. Property-panel inputs dispatch on EVERY input
  event so the canvas tracks in real time (color drags fire ~16ms apart);
  consecutive ops hitting the same block + operation + property key set
  within this window are ONE gesture: the held outbound op is replaced by the
  latest forward op, and only the settled op is sent to Convex. A gesture
  ends when the window lapses, the field blurs (endCoalescing), or a
  different target or property is edited. One gesture = one Convex op = one
  server-side undo step.
*/
export const UNDO_COALESCE_WINDOW_MS = 120;

/*
  A dispatchable content input: a plain email-sdk Operation, or one of the
  intent-shaped inputs (styleTextSpan, scaffoldSection) whose translation to
  a canonical op (updateText / addSection) happens inside
  dispatchContentAction (SDK resolveOperation hooks) against the CURRENT
  local document. Type-only union — no dispatch logic branches on it.
*/
export type DispatchableOp = Operation | StyleTextSpanInput | ScaffoldSectionInput | AddSectionDividerInput;

/*
  Coalesce key for an op, or null when the op never coalesces.
*/
function getCoalesceKey(op: DispatchableOp): string | null {
  if (op.name === "updateBlockProperties") {
    return `updateBlockProperties:${op.blockId}:${Object.keys(op.properties).sort().join(",")}`;
  }
  if (op.name === "updateDocumentSettings") {
    return `updateDocumentSettings:${Object.keys(op.globals).sort().join(",")}`;
  }
  return null;
}

/*
  One op in the outbound overlay (held, in flight, or acked-awaiting-snapshot).
*/
interface PendingOp {
  kind: "op";
  /*
    Local identity (server versions don't exist until the ack).
  */
  clientId: string;
  /*
    The RESOLVED operation (styleTextSpan intents resolve to updateText).
  */
  op: Operation;
  /*
    The raw styleTextSpan intent when this pending op came from one (null
    otherwise). Sent to Convex INSTEAD of the locally-resolved op so the
    server re-runs the same deterministic translation against the
    authoritative document (agentText.applyAgentStyleTextSpan); `op` remains
    what the local overlay replays for instant feedback.
  */
  styleTextSpanIntent: StyleTextSpanInput | null;
  context: ActionContext;
  /*
    True while the op is held open for gesture coalescing (not yet sent).
  */
  isHeld: boolean;
  /*
    Discriminates the gesture: op name + target + sorted property keys.
  */
  coalesceKey: string | null;
  /*
    Timestamp of the gesture's most recent dispatch (epoch ms).
  */
  lastDispatchedAt: number;
  /*
    Server headVersion after this op, once the mutation acked (null before).
  */
  confirmedVersion: number | null;
  /*
    True when the op's text came from outside the block's editor (Clear
    content), so the server must also overwrite any open sync doc.
  */
  shouldForceTextSyncDocs: boolean;
}

/*
  A batch revert in the outbound overlay (see revertBatchOptimistically).
  Rebases like any pending op: its inverse ops are replayed over the server
  doc until the snapshot covering the revert's acked version arrives, so the
  restore shows at once and is never applied twice. The inverses only set
  values back, so replaying them over a server doc that already holds part
  of the revert changes nothing.
*/
interface PendingBatchRevert {
  kind: "batchRevert";
  clientId: string;
  batchId: string;
  /*
    Newest first, as the SDK's applyOperations returns them.
  */
  inverseOps: Operation[];
  isHeld: false;
  /*
    Server headVersion after the revert, once the mutation acked (null before).
  */
  confirmedVersion: number | null;
}

/*
  Everything the local overlay still replays over the server doc.
*/
export type PendingEntry = PendingOp | PendingBatchRevert;

/*
  Replay one overlay entry onto a doc.
*/
function applyPendingEntry(
  doc: EmailDocument,
  pending: PendingEntry,
): { isOk: true; doc: EmailDocument } | { isOk: false } {
  const result =
    pending.kind === "op"
      ? applyOperation(doc, pending.op)
      : applyOperations(doc, pending.inverseOps);
  return result.isOk ? { isOk: true, doc: result.doc } : { isOk: false };
}

function describePendingEntry(pending: PendingEntry): string {
  return pending.kind === "op" ? pending.op.name : `revert of ${pending.batchId}`;
}

/*
  Route ONE settled operation to the correct Convex mutation — THE wire-out
  seam shared by the store's own outbound overlay (sendPendingOp) and the
  chat panel's mid-turn-draft-switch path (use-flock-chat.ts, which must
  land a turn's ops in the document the turn STARTED in even when that
  document is no longer the connected one).

  Phase 5.3 routing: agent `updateText` ops go through
  agentText.applyAgentTextEdit, which records the SAME standard op row
  (author/batchId provenance intact) AND merges the edit into the block's
  live ProseMirror sync doc via the component's server-side transform — so
  an agent rewrite lands as a minimal targeted change that rebases against
  concurrent human keystrokes instead of clobbering them. Agent
  `styleTextSpan` intents route through the sibling
  agentText.applyAgentStyleTextSpan, which re-runs the same deterministic
  find→marks translation against the AUTHORITATIVE document before recording
  the one resulting updateText op the same way. All mutations return the
  same result shape, so callers share their ack/failure handling. User
  `updateText` session ops keep using applyOperations: their content ALREADY
  came from the sync doc, so transforming it again would be circular.
*/
export function submitOperationToConvex({
  convexClient,
  documentId,
  op,
  styleTextSpanIntent,
  context,
  shouldForceTextSyncDocs = false,
}: {
  convexClient: ConvexReactClient;
  documentId: Id<"documents">;
  /*
    The RESOLVED operation (styleTextSpan intents resolve to updateText).
  */
  op: Operation;
  /*
    The raw styleTextSpan intent when `op` came from one (null otherwise).
  */
  styleTextSpanIntent: StyleTextSpanInput | null;
  context: ActionContext;
  /*
    See PendingOp.shouldForceTextSyncDocs. Only ever sent when true, so an
    ordinary save keeps the shape every deployed server accepts.
  */
  shouldForceTextSyncDocs?: boolean;
}) {
  const isAgentAuthored = context.author === "agent";
  const isAgentSpanStyle = isAgentAuthored && styleTextSpanIntent !== null;
  const isAgentTextEdit = isAgentAuthored && !isAgentSpanStyle && op.name === "updateText";
  return isAgentSpanStyle
    ? convexClient.mutation(api.agentText.applyAgentStyleTextSpan, {
        documentId,
        input: styleTextSpanIntent,
        context,
      })
    : isAgentTextEdit
      ? convexClient.mutation(api.agentText.applyAgentTextEdit, {
          documentId,
          op,
          context,
        })
      : convexClient.mutation(api.documents.applyOperations, {
          documentId,
          ops: [op],
          context,
          ...(shouldForceTextSyncDocs ? { shouldForceTextSyncDocs: true } : {}),
        });
}

/*
  True when an op would be sent through documents.applyOperations, the one
  route that takes a list: everything except an agent's text edits, which
  submitOperationToConvex routes through agentText so they merge into the
  block's live sync doc.
*/
function isApplyOperationsRoute({
  op,
  styleTextSpanIntent,
  context,
}: {
  op: Operation;
  styleTextSpanIntent: StyleTextSpanInput | null;
  context: ActionContext;
}): boolean {
  const isAgentAuthored = context.author === "agent";
  return !(isAgentAuthored && (styleTextSpanIntent !== null || op.name === "updateText"));
}

/*
  The server's cap on one applyOperations call (MAX_OPERATIONS_PER_CALL in
  convex/model/emailDocuments.ts). A longer batch goes as several calls.
*/
export const MAX_OPERATIONS_PER_SAVE = 100;

/*
  dispatchBatch's provenance, plus whether the batch's text came from
  outside the editor (see PendingOp.shouldForceTextSyncDocs). The flag is
  taken off before the provenance becomes the op context.
*/
export type DispatchBatchOptions = DispatchProvenance & { shouldForceTextSyncDocs?: boolean };

/*
  Result of dispatchBatch. A failure names the first op that could not apply;
  nothing was applied or sent.
*/
export type DispatchBatchResult =
  | { isOk: true; doc: EmailDocument; ops: Operation[] }
  | {
      isOk: false;
      failedOperationIndex: number;
      errors: Extract<DispatchContentActionResult, { isOk: false }>["errors"];
      failureKind: Extract<DispatchContentActionResult, { isOk: false }>["failureKind"];
    };

/*
  Replay the still-pending overlay onto a server doc (dropping covered/conflicting ops).
*/
function rebasePendingOps({
  serverDoc,
  serverHeadVersion,
  pendingOps,
}: {
  serverDoc: EmailDocument;
  serverHeadVersion: number;
  pendingOps: PendingEntry[];
}): { doc: EmailDocument; pendingOps: PendingEntry[] } {
  let doc = serverDoc;
  const remaining: PendingEntry[] = [];
  for (const pending of pendingOps) {
    const isCoveredByServer =
      pending.confirmedVersion !== null && pending.confirmedVersion <= serverHeadVersion;
    if (isCoveredByServer) {
      continue;
    }
    const result = applyPendingEntry(doc, pending);
    if (result.isOk) {
      doc = result.doc;
      remaining.push(pending);
    } else {
      /*
        A remote edit invalidated this not-yet-applied local op (e.g. the
        target block was deleted in another tab). Drop it; the server wins.
      */
      console.warn(`pending ${describePendingEntry(pending)} no longer applies after rebase; dropped`);
    }
  }
  return { doc, pendingOps: remaining };
}

const HISTORY_FAILURE_MESSAGES: Record<string, string> = {
  nothing_to_undo: "Nothing to undo.",
  nothing_to_redo: "Nothing to redo.",
  conflict: "Couldn't apply — a newer change conflicts with it.",
  document_not_found: "This document no longer exists.",
  batch_not_found: "Those changes couldn't be found.",
  nothing_to_revert: "Those changes were already reverted.",
  invalid_version: "That version doesn't exist.",
  nothing_to_restore: "The document is already at this version.",
  too_many_operations: "Too many changes since that version to restore in one step.",
};

function toHistoryFailureMessage(reason: string): string {
  return HISTORY_FAILURE_MESSAGES[reason] ?? `Couldn't apply (${reason}).`;
}

/*
  Result surfaced to the AI-batch revert affordance.
*/
export type RevertBatchResult = { isOk: true } | { isOk: false; message: string };

/*
  Result surfaced to the history panel's restore affordance.
*/
export type RestoreVersionResult = { isOk: true } | { isOk: false; message: string };

export interface EditorState {
  /*
    The rendered email document: server head + the pending local overlay,
    with every component instance expanded into ordinary blocks. Everything
    the canvas, panels and selection read; the same object as storedDoc for
    a document without components.
  */
  doc: EmailDocument;
  /*
    The same document as stored (server head + overlay): component
    instances stay instances. What is sent to Convex, the chat route and the
    markup edit script.
  */
  storedDoc: EmailDocument;
  /*
    Last server snapshot from the reactive getDocument query (null until loaded).
  */
  serverDoc: EmailDocument | null;
  serverHeadVersion: number;
  /*
    True once the first server snapshot has been applied.
  */
  isDocumentReady: boolean;
  /*
    The Convex document this store is bound to (null before connect).
  */
  documentId: Id<"documents"> | null;
  /*
    The canvas the connected document lives on (null before connect). Held
    here — not derived from the reactive snapshot — so the drafts bar keeps
    its canvas while a draft switch's new subscription is still loading
    (the snapshot goes undefined in that window; this does not).
  */
  canvasId: Id<"canvases"> | null;
  /*
    The anonymous session id — authorId for user ops and history calls.
  */
  authorId: string | null;
  /*
    Outbound overlay: held/in-flight/acked-awaiting-snapshot ops, oldest first.
  */
  pendingOps: PendingEntry[];
  /*
    Server-derived button states (fed from the history.canUndoRedo query).
  */
  canUndo: boolean;
  canRedo: boolean;
  /*
    Transient user-facing notice (undo/redo/revert failures, dropped ops).
  */
  notice: string | null;
  /*
    The currently selected block on the canvas, or null for no selection.
  */
  selectedBlockId: BlockId | null;
  /*
    The text block whose inline rich-text editor is open, or null. At most
    one editor is open at a time; while open, canvas selection stays on it.
  */
  editingBlockId: BlockId | null;
  /*
    The block a hovered breadcrumb chip is previewing, or null. Its shell
    draws a DASHED outline in that block's level colour — a preview of what
    clicking the chip would select, which is why selecting anything clears
    it: the dashed line becomes the selected block's solid one. Lives here
    (not in a module-level store) because the instance is already scoped to
    one document, and forked sibling drafts share block ids.
  */
  hoverPreviewBlockId: BlockId | null;
  /*
    Canvas viewport width preset.
  */
  viewport: Viewport;
  /*
    Desktop and mobile side by side. The live editor keeps the desktop
    layout and a rendered mobile preview sits beside it.
  */
  isDualView: boolean;
  /*
    Dark mode preview: the visible view(s) swap to the rendered email as a
    dark mode inbox would show it. Preview only; editing waits until it is off.
  */
  isDarkPreview: boolean;
  darkModeClientId: DarkModeClientId;

  /*
    Bind the store to a loaded Convex document (called by StudioShell on load and on draft switch).
  */
  connectDocument: (input: {
    convexClient: ConvexReactClient;
    documentId: Id<"documents">;
    canvasId: Id<"canvases">;
    authorId: string;
  }) => void;
  /*
    Detach from the current document and clear all document-scoped state.
  */
  resetDocumentState: () => void;
  /*
    Feed a reactive getDocument snapshot in; rebases the pending overlay.
  */
  applyServerSnapshot: (input: { doc: EmailDocument; headVersion: number }) => void;
  /*
    Feed the reactive canUndoRedo query result in.
  */
  setHistoryAvailability: (input: { canUndo: boolean; canRedo: boolean }) => void;

  /**
   * The only mutation entry point: dispatch one content operation through the
   * SDK action registry. Applies locally (instant) and forwards the settled
   * op to Convex. Returns the full LOCAL dispatch result so callers can
   * surface structured errors synchronously. `provenance` overrides the
   * default local-user authorship (see {@link DispatchProvenance}); agent
   * ops never coalesce — each is sent immediately with its own identity.
   */
  dispatch: (op: DispatchableOp, provenance?: DispatchProvenance) => DispatchContentActionResult;
  /*
    A bulk edit as ONE save: every op is applied locally in order (all or
    nothing), then the whole list goes to Convex in as few calls as the
    routes allow, sharing one provenance (and so one batchId). Never
    coalesces; a held typing gesture is settled first so the server keeps
    the local order. Use it wherever one click produces many ops.
  */
  dispatchBatch: (ops: DispatchableOp[], options?: DispatchBatchOptions) => DispatchBatchResult;
  /*
    Explicitly end the active gesture (field blur / picker close): flushes
    the held op to Convex; the next dispatch starts a fresh gesture.
  */
  endCoalescing: () => void;
  /*
    Server-side per-author undo (history.undo). Failures still surface as a
    notice for the toolbar's benefit, and are ALSO returned: the agent's undo
    tool reports this outcome back to the model, so "nothing to undo" has to
    be something a caller can read, not only something a toast says and
    forgets. See lib/history-step-report.ts.
  */
  undo: () => Promise<HistoryStepOutcome>;
  /** Server-side per-author redo (history.redo) — same contract as {@link undo}. */
  redo: () => Promise<HistoryStepOutcome>;
  /*
    Revert one AI turn's batch (history.revertBatch).
  */
  revertAgentBatch: (batchId: string) => Promise<RevertBatchResult>;
  /*
    Revert a batch this browser applied (history.revertBatch), showing the
    result at once: `inverseOps` (newest first, captured when the batch was
    applied) are replayed locally while the server call waits its turn
    behind the batch's own ops. On failure the overlay drops them, so the
    document goes back to what the server holds.
  */
  revertBatchOptimistically: (input: {
    batchId: string;
    inverseOps: Operation[];
  }) => Promise<RevertBatchResult>;
  /*
    Restore the document to a historical version (history.rollbackToVersion).
  */
  restoreVersion: (version: number) => Promise<RestoreVersionResult>;

  showNotice: (message: string) => void;
  dismissNotice: () => void;

  selectBlock: (blockId: BlockId | null) => void;
  /*
    Open the inline rich-text editor for a text block (also selects it).
    Selecting any other block — or deselecting — closes the open editor;
    the editor component commits its session on unmount.
  */
  startTextEditing: (blockId: BlockId) => void;
  /*
    Close the inline rich-text editor (selection is left untouched).
  */
  stopTextEditing: () => void;
  /*
    Arm (or clear) the dashed ancestor-hover preview outline.
  */
  setHoverPreviewBlock: (blockId: BlockId | null) => void;
  setViewport: (viewport: Viewport) => void;
  setDualView: () => void;
  setIsDarkPreview: (isDarkPreview: boolean) => void;
  setDarkModeClientId: (clientId: DarkModeClientId) => void;
}

/*
  Keep the selection only if the block still exists in the new document.
*/
function reconcileSelection(
  selectedBlockId: BlockId | null,
  doc: EmailDocument,
): BlockId | null {
  return selectedBlockId !== null && doc[selectedBlockId] !== undefined
    ? selectedBlockId
    : null;
}

/*
  The stored document and the expanded one every reader sees.
*/
function withDocument(storedDoc: EmailDocument): { storedDoc: EmailDocument; doc: EmailDocument } {
  return { storedDoc, doc: expandComponentInstances(storedDoc) };
}

/*
  The block id to tell the agent about for a selection: an expanded child
  of a component instance is not in the stored document the agent reads,
  so it is named by its instance section instead.
*/
export function toStoredSelectionId({
  storedDoc,
  blockId,
}: {
  storedDoc: EmailDocument;
  blockId: BlockId | null;
}): BlockId | null {
  if (blockId === null || storedDoc[blockId] !== undefined) return blockId;
  return getExpandedBlockOrigins(storedDoc).get(blockId)?.instanceId ?? blockId;
}

/*
  One independent editor-store instance (vanilla zustand StoreApi).
*/
export type EditorStoreApi = StoreApi<EditorState>;

/*
  THE FACTORY: one fully independent editor store — its own rendered doc,
  server mirror, pending-op overlay, selection, gesture timers, and Convex
  client binding. Two instances never share document state.
*/
export function createEditorStore(): EditorStoreApi {
  return createStore<EditorState>()((set, get) => {
  /*
    The Convex client is runtime wiring, not renderable state.
  */
  let convexClient: ConvexReactClient | null = null;
  let flushTimerId: ReturnType<typeof setTimeout> | null = null;
  let noticeTimerId: ReturnType<typeof setTimeout> | null = null;

  const getHeldOp = (): PendingOp | null => {
    const lastPending = get().pendingOps[get().pendingOps.length - 1];
    return lastPending !== undefined && lastPending.kind === "op" && lastPending.isHeld
      ? lastPending
      : null;
  };

  /*
    Remove one pending entry (send failure) and rebase the doc without it.
    A null notice leaves telling the person to the caller.
  */
  const dropPendingOp = (clientId: string, noticeMessage: string | null): void => {
    set((state) => {
      const pendingOps = state.pendingOps.filter((pending) => pending.clientId !== clientId);
      if (state.serverDoc === null) {
        return { pendingOps };
      }
      const rebased = rebasePendingOps({
        serverDoc: state.serverDoc,
        serverHeadVersion: state.serverHeadVersion,
        pendingOps,
      });
      const documents = withDocument(rebased.doc);
      return {
        pendingOps: rebased.pendingOps,
        ...documents,
        selectedBlockId: reconcileSelection(state.selectedBlockId, documents.doc),
        editingBlockId: reconcileSelection(state.editingBlockId, documents.doc),
      };
    });
    if (noticeMessage !== null) {
      get().showNotice(noticeMessage);
    }
  };

  /*
    Record the server version a pending entry landed at; prune it now if the
    snapshot covering that version already arrived.
  */
  function confirmPendingEntry(clientId: string, confirmedVersion: number): void {
    set((state) => {
      const pendingOpsWithAck = state.pendingOps.map((candidate) =>
        candidate.clientId === clientId ? { ...candidate, confirmedVersion } : candidate,
      );
      if (state.serverDoc !== null && confirmedVersion <= state.serverHeadVersion) {
        const rebased = rebasePendingOps({
          serverDoc: state.serverDoc,
          serverHeadVersion: state.serverHeadVersion,
          pendingOps: pendingOpsWithAck,
        });
        return { pendingOps: rebased.pendingOps, ...withDocument(rebased.doc) };
      }
      return { pendingOps: pendingOpsWithAck };
    });
  }

  /*
    Submit one pending op to Convex applyOperations and track its outcome.
  */
  const sendPendingOp = (clientId: string): void => {
    const { documentId, pendingOps } = get();
    const pending = pendingOps.find((candidate) => candidate.clientId === clientId);
    if (
      pending === undefined ||
      pending.kind !== "op" ||
      documentId === null ||
      convexClient === null
    ) {
      return;
    }
    if (pending.isHeld) {
      set((state) => ({
        pendingOps: state.pendingOps.map((candidate) =>
          candidate.kind === "op" && candidate.clientId === clientId
            ? { ...candidate, isHeld: false }
            : candidate,
        ),
      }));
    }
    /*
      Routing (agentText vs applyOperations) lives in submitOperationToConvex,
      shared with the chat panel's mid-turn-draft-switch path.
    */
    const mutationPromise = submitOperationToConvex({
      convexClient,
      documentId,
      op: pending.op,
      styleTextSpanIntent: pending.styleTextSpanIntent,
      context: pending.context,
      shouldForceTextSyncDocs: pending.shouldForceTextSyncDocs,
    });
    mutationPromise
      .then((result) => {
        if (!result.isOk) {
          dropPendingOp(clientId, null);
          reportRolledBackSave({
            reason: "rejected",
            opNames: [pending.op.name],
            errors: result.errors,
            failedOperationIndex: result.failedOperationIndex,
          });
          return;
        }
        confirmPendingEntry(clientId, result.headVersion);
      })
      .catch((error: unknown) => {
        dropPendingOp(clientId, null);
        reportRolledBackSave({ reason: "connection", opNames: [pending.op.name], cause: error });
      });
  };

  /*
    Submit several pending ops in ONE applyOperations call: they land
    together at one server version, so one ack confirms all of them.
  */
  function sendPendingOpGroup(group: PendingOp[]): void {
    const { documentId } = get();
    const first = group[0];
    if (first === undefined || documentId === null || convexClient === null) {
      return;
    }
    const clientIds = new Set(group.map((pending) => pending.clientId));
    const opNames = group.map((pending) => pending.op.name);
    function dropGroup(rollback: Omit<RolledBackSave, "opNames">): void {
      for (const clientId of clientIds) {
        dropPendingOp(clientId, null);
      }
      reportRolledBackSave({ ...rollback, opNames });
    }
    convexClient
      .mutation(api.documents.applyOperations, {
        documentId,
        ops: group.map((pending) => pending.op),
        context: first.context,
        ...(first.shouldForceTextSyncDocs ? { shouldForceTextSyncDocs: true } : {}),
      })
      .then((result) => {
        if (!result.isOk) {
          dropGroup({
            reason: "rejected",
            errors: result.errors,
            failedOperationIndex: result.failedOperationIndex,
          });
          return;
        }
        for (const clientId of clientIds) {
          confirmPendingEntry(clientId, result.headVersion);
        }
      })
      .catch((error: unknown) => {
        dropGroup({ reason: "connection", cause: error });
      });
  }

  /*
    Send freshly queued ops in order: runs of applyOperations-routed ops go
    as one call each (up to the server's cap), anything else on its own.
  */
  function sendPendingOpsInOrder(pendingOps: PendingOp[]): void {
    let group: PendingOp[] = [];
    function sendGroup(): void {
      if (group.length === 1) {
        sendPendingOp(group[0]!.clientId);
      } else if (group.length > 1) {
        sendPendingOpGroup(group);
      }
      group = [];
    }
    for (const pending of pendingOps) {
      if (!isApplyOperationsRoute(pending)) {
        sendGroup();
        sendPendingOp(pending.clientId);
        continue;
      }
      group.push(pending);
      if (group.length === MAX_OPERATIONS_PER_SAVE) {
        sendGroup();
      }
    }
    sendGroup();
  }

  /*
    Settle the open gesture: send its held op now.
  */
  const flushHeldOp = (): void => {
    if (flushTimerId !== null) {
      clearTimeout(flushTimerId);
      flushTimerId = null;
    }
    const heldOp = getHeldOp();
    if (heldOp !== null) {
      sendPendingOp(heldOp.clientId);
    }
  };

  /*
    (Re)arm the gesture-settle timer.
  */
  const scheduleFlush = (): void => {
    if (flushTimerId !== null) {
      clearTimeout(flushTimerId);
    }
    flushTimerId = setTimeout(() => {
      flushTimerId = null;
      flushHeldOp();
    }, UNDO_COALESCE_WINDOW_MS);
  };

  const emptyDocument = createEmptyDocument();
  return {
    doc: emptyDocument,
    storedDoc: emptyDocument,
    serverDoc: null,
    serverHeadVersion: 0,
    isDocumentReady: false,
    documentId: null,
    canvasId: null,
    authorId: null,
    pendingOps: [],
    canUndo: false,
    canRedo: false,
    notice: null,
    selectedBlockId: null,
    editingBlockId: null,
    hoverPreviewBlockId: null,
    viewport: "desktop",
    isDualView: false,
    isDarkPreview: false,
    darkModeClientId: DEFAULT_DARK_MODE_CLIENT_ID,

    connectDocument: ({ convexClient: client, documentId, canvasId, authorId }) => {
      convexClient = client;
      set({ documentId, canvasId, authorId });
    },

    resetDocumentState: () => {
      if (flushTimerId !== null) {
        clearTimeout(flushTimerId);
        flushTimerId = null;
      }
      set({
        ...withDocument(createEmptyDocument()),
        serverDoc: null,
        serverHeadVersion: 0,
        isDocumentReady: false,
        documentId: null,
        canvasId: null,
        pendingOps: [],
        canUndo: false,
        canRedo: false,
        notice: null,
        selectedBlockId: null,
        editingBlockId: null,
        hoverPreviewBlockId: null,
      });
    },

    applyServerSnapshot: ({ doc, headVersion }) => {
      set((state) => {
        const rebased = rebasePendingOps({
          serverDoc: doc,
          serverHeadVersion: headVersion,
          pendingOps: state.pendingOps,
        });
        const documents = withDocument(rebased.doc);
        return {
          serverDoc: doc,
          serverHeadVersion: headVersion,
          ...documents,
          pendingOps: rebased.pendingOps,
          isDocumentReady: true,
          selectedBlockId: reconcileSelection(state.selectedBlockId, documents.doc),
          editingBlockId: reconcileSelection(state.editingBlockId, documents.doc),
        };
      });
    },

    setHistoryAvailability: ({ canUndo, canRedo }) => set({ canUndo, canRedo }),

    dispatch: (op, provenance) => {
      const context = buildDispatchContext({
        sessionAuthorId: get().authorId,
        ...(provenance === undefined ? {} : { provenance }),
      });
      /*
        The action runs on the expanded document the canvas shows; an edit
        inside a component instance comes back as the stored operations it
        amounts to (an override, or a detach-and-edit), see
        dispatchStoredContentAction. Without components `ops` is [op].
      */
      const result = dispatchStoredContentAction({
        registry: emailActionRegistry,
        doc: get().storedDoc,
        name: op.name,
        input: op,
        context,
      });
      if (!result.isOk) {
        /*
          Surface for debugging; UI controls are built to only emit valid ops.
          Agent-authored failures are an EXPECTED path (the chat panel surfaces
          them as failed chips and reports them back to the model), so they are
          not console noise.
        */
        if (context.author !== "agent") {
          console.error(`dispatch(${op.name}) failed`, result.errors);
        }
        return result;
      }

      /*
        1. Instant local apply — the input path never waits on Convex.
      */
      set((state) => ({
        doc: result.doc,
        storedDoc: result.storedDoc,
        selectedBlockId: reconcileSelection(state.selectedBlockId, result.doc),
        editingBlockId: reconcileSelection(state.editingBlockId, result.doc),
      }));

      /*
        An edit that had to become several stored operations (detaching
        more than one instance) goes as one save, never coalesced.
      */
      if (result.ops.length !== 1) {
        flushHeldOp();
        const now = Date.now();
        const pendingGroup: PendingOp[] = result.ops.map((storedOp) => ({
          kind: "op",
          clientId: crypto.randomUUID(),
          op: storedOp,
          styleTextSpanIntent: null,
          context,
          isHeld: false,
          coalesceKey: null,
          lastDispatchedAt: now,
          confirmedVersion: null,
          shouldForceTextSyncDocs: false,
        }));
        set((state) => ({ pendingOps: [...state.pendingOps, ...pendingGroup] }));
        sendPendingOpsInOrder(pendingGroup);
        return result;
      }

      /*
        2. Outbound bookkeeping. Agent ops never coalesce: each tool call is a
        discrete edit with its own provenance.
      */
      const now = Date.now();
      /*
        result.op is always a plain, canonical Operation: for styleTextSpan the
        SDK's resolveOperation hook already translated the intent into an
        updateText op against the current doc — that's what the local overlay
        replays, and it is exactly what submitOperationToConvex sends. On an
        instance child it is the stored operation it became instead.
      */
      const appliedOp = result.ops[0]!;
      const isTranslated = appliedOp !== result.op;
      /*
        A gesture on an instance child coalesces as overrides (the latest
        override supersedes the held one); one that detached the instance
        is sent at once, and the rest of the gesture edits ordinary blocks.
      */
      const baseCoalesceKey = context.author === "agent" ? null : getCoalesceKey(op);
      const coalesceKey =
        baseCoalesceKey === null || !isTranslated
          ? baseCoalesceKey
          : appliedOp.name === "setInstanceOverride"
            ? `override:${baseCoalesceKey}`
            : null;
      const styleTextSpanIntent = op.name === "styleTextSpan" && !isTranslated ? op : null;
      const heldOp = getHeldOp();
      const isSameGesture =
        coalesceKey !== null &&
        heldOp !== null &&
        heldOp.coalesceKey === coalesceKey &&
        now - heldOp.lastDispatchedAt <= UNDO_COALESCE_WINDOW_MS;

      if (isSameGesture) {
        /*
          Extend the open gesture: the latest forward op supersedes the held
          one entirely (same target, same property keys, newest values).
        */
        set((state) => ({
          pendingOps: state.pendingOps.map((candidate) =>
            candidate.kind === "op" && candidate.clientId === heldOp.clientId
              ? { ...candidate, op: appliedOp, lastDispatchedAt: now }
              : candidate,
          ),
        }));
        scheduleFlush();
        return result;
      }

      /*
        A new edit always settles the previous gesture first (server order
        must match local apply order).
      */
      flushHeldOp();
      const pending: PendingOp = {
        kind: "op",
        clientId: crypto.randomUUID(),
        op: appliedOp,
        styleTextSpanIntent,
        context,
        isHeld: coalesceKey !== null,
        coalesceKey,
        lastDispatchedAt: now,
        confirmedVersion: null,
        shouldForceTextSyncDocs: false,
      };
      set((state) => ({ pendingOps: [...state.pendingOps, pending] }));
      if (coalesceKey === null) {
        sendPendingOp(pending.clientId);
      } else {
        scheduleFlush();
      }
      return result;
    },

    dispatchBatch: (ops, options = {}) => {
      const { shouldForceTextSyncDocs = false, ...provenance } = options;
      const context = buildDispatchContext({ sessionAuthorId: get().authorId, provenance });
      /*
        Apply the whole batch to a working copy first: all or nothing.
      */
      let storedDoc = get().storedDoc;
      let doc = get().doc;
      const applied: { op: Operation; styleTextSpanIntent: StyleTextSpanInput | null }[] = [];
      for (const [index, op] of ops.entries()) {
        const result = dispatchStoredContentAction({
          registry: emailActionRegistry,
          doc: storedDoc,
          name: op.name,
          input: op,
          context,
        });
        if (!result.isOk) {
          if (context.author !== "agent") {
            console.error(`dispatchBatch(${op.name}) failed at ${index}`, result.errors);
          }
          return {
            isOk: false as const,
            failedOperationIndex: index,
            errors: result.errors,
            failureKind: result.failureKind,
          };
        }
        doc = result.doc;
        storedDoc = result.storedDoc;
        const isTranslated = result.ops.length !== 1 || result.ops[0] !== result.op;
        for (const storedOp of result.ops) {
          applied.push({
            op: storedOp,
            styleTextSpanIntent: op.name === "styleTextSpan" && !isTranslated ? op : null,
          });
        }
      }
      /*
        A held gesture is older than this batch: it goes to the server first.
      */
      flushHeldOp();
      const now = Date.now();
      const pendingOps: PendingOp[] = applied.map((entry) => ({
        kind: "op",
        clientId: crypto.randomUUID(),
        op: entry.op,
        styleTextSpanIntent: entry.styleTextSpanIntent,
        context,
        isHeld: false,
        coalesceKey: null,
        lastDispatchedAt: now,
        confirmedVersion: null,
        shouldForceTextSyncDocs,
      }));
      set((state) => ({
        doc,
        storedDoc,
        pendingOps: [...state.pendingOps, ...pendingOps],
        selectedBlockId: reconcileSelection(state.selectedBlockId, doc),
        editingBlockId: reconcileSelection(state.editingBlockId, doc),
      }));
      sendPendingOpsInOrder(pendingOps);
      return { isOk: true as const, doc, ops: applied.map((entry) => entry.op) };
    },

    endCoalescing: () => flushHeldOp(),

    undo: async () => {
      const { documentId, authorId } = get();
      if (documentId === null || authorId === null || convexClient === null) {
        return { isOk: false as const, reason: "not_connected" as const };
      }
      /*
        Settle the open gesture first so it is what gets undone.
      */
      flushHeldOp();
      try {
        const result = await convexClient.mutation(api.history.undo, { documentId, authorId });
        if (!result.isOk) {
          get().showNotice(toHistoryFailureMessage(result.reason));
        }
        return toHistoryStepOutcome(result);
      } catch {
        get().showNotice("Undo failed (connection error).");
        return { isOk: false as const, reason: "connection_error" as const };
      }
    },

    redo: async () => {
      const { documentId, authorId } = get();
      if (documentId === null || authorId === null || convexClient === null) {
        return { isOk: false as const, reason: "not_connected" as const };
      }
      flushHeldOp();
      try {
        const result = await convexClient.mutation(api.history.redo, { documentId, authorId });
        if (!result.isOk) {
          get().showNotice(toHistoryFailureMessage(result.reason));
        }
        return toHistoryStepOutcome(result);
      } catch {
        get().showNotice("Redo failed (connection error).");
        return { isOk: false as const, reason: "connection_error" as const };
      }
    },

    revertAgentBatch: async (batchId) => {
      const { documentId, authorId } = get();
      if (documentId === null || authorId === null || convexClient === null) {
        return { isOk: false as const, message: "Not connected to the document." };
      }
      flushHeldOp();
      try {
        const result = await convexClient.mutation(api.history.revertBatch, {
          documentId,
          batchId,
          authorId,
        });
        if (!result.isOk) {
          return { isOk: false as const, message: toHistoryFailureMessage(result.reason) };
        }
        return { isOk: true as const };
      } catch {
        return { isOk: false as const, message: "Revert failed (connection error)." };
      }
    },

    revertBatchOptimistically: async ({ batchId, inverseOps }) => {
      const { documentId, authorId } = get();
      const client = convexClient;
      if (documentId === null || authorId === null || client === null) {
        return { isOk: false as const, message: "Not connected to the document." };
      }
      /*
        Settle the open gesture first so the server sees it before the revert.
      */
      flushHeldOp();
      const pending: PendingBatchRevert = {
        kind: "batchRevert",
        clientId: crypto.randomUUID(),
        batchId,
        inverseOps,
        isHeld: false,
        confirmedVersion: null,
      };
      /*
        Restore now. If the inverses no longer apply locally (someone else
        rewrote those blocks), nothing is shown early and the server decides.
      */
      const restored = applyPendingEntry(get().storedDoc, pending);
      if (restored.isOk) {
        const documents = withDocument(restored.doc);
        set((state) => ({
          ...documents,
          pendingOps: [...state.pendingOps, pending],
          selectedBlockId: reconcileSelection(state.selectedBlockId, documents.doc),
          editingBlockId: reconcileSelection(state.editingBlockId, documents.doc),
        }));
      }
      try {
        const result = await client.mutation(api.history.revertBatch, {
          documentId,
          batchId,
          authorId,
        });
        if (!result.isOk) {
          dropPendingOp(pending.clientId, null);
          return { isOk: false as const, message: toHistoryFailureMessage(result.reason) };
        }
        confirmPendingEntry(pending.clientId, result.headVersion);
        return { isOk: true as const };
      } catch {
        dropPendingOp(pending.clientId, null);
        return { isOk: false as const, message: "Revert failed (connection error)." };
      }
    },

    restoreVersion: async (version) => {
      const { documentId, authorId } = get();
      if (documentId === null || authorId === null || convexClient === null) {
        return { isOk: false as const, message: "Not connected to the document." };
      }
      flushHeldOp();
      try {
        const result = await convexClient.mutation(api.history.rollbackToVersion, {
          documentId,
          version,
          authorId,
        });
        if (!result.isOk) {
          return { isOk: false as const, message: toHistoryFailureMessage(result.reason) };
        }
        return { isOk: true as const };
      } catch {
        return { isOk: false as const, message: "Restore failed (connection error)." };
      }
    },

    showNotice: (message) => {
      if (noticeTimerId !== null) {
        clearTimeout(noticeTimerId);
      }
      noticeTimerId = setTimeout(() => {
        noticeTimerId = null;
        set({ notice: null });
      }, 4000);
      set({ notice: message });
    },

    dismissNotice: () => {
      if (noticeTimerId !== null) {
        clearTimeout(noticeTimerId);
        noticeTimerId = null;
      }
      set({ notice: null });
    },

    selectBlock: (blockId) =>
      set((state) => ({
        selectedBlockId: blockId,
        /*
          Moving selection off the block being edited closes its editor
          (the unmounting editor commits its session).
        */
        editingBlockId: state.editingBlockId === blockId ? state.editingBlockId : null,
        /*
          Selecting always ends the preview: the chip that armed it belongs
          to the OLD selection's stack and unmounts on this very update, so
          its mouseleave would never fire. Clearing here is what turns the
          dashed preview into the new selection's solid outline.
        */
        hoverPreviewBlockId: null,
      })),
    startTextEditing: (blockId) =>
      set({ selectedBlockId: blockId, editingBlockId: blockId }),
    stopTextEditing: () => set({ editingBlockId: null }),
    setHoverPreviewBlock: (blockId) => set({ hoverPreviewBlockId: blockId }),
    setViewport: (viewport) => set({ viewport, isDualView: false }),
    setDualView: () => set({ viewport: "desktop", isDualView: true }),
    setIsDarkPreview: (isDarkPreview) =>
      set(isDarkPreview ? { isDarkPreview, selectedBlockId: null, editingBlockId: null } : { isDarkPreview }),
    setDarkModeClientId: (darkModeClientId) => set({ darkModeClientId }),
  };
  });
}

/*
  ---------------------------------------------------------------------------
  Per-document registry — one cached instance per documentId
  ---------------------------------------------------------------------------
*/

interface EditorStoreRegistryEntry {
  store: EditorStoreApi;
  /*
    Mounted holders (frames, pinned chat turns). Disposed when it hits 0.
  */
  referenceCount: number;
}

const editorStoreRegistry = new Map<Id<"documents">, EditorStoreRegistryEntry>();

/**
 * Get (or create) THE store instance for a document and take a reference.
 * Lifecycle contract: every acquire is paired with one
 * {@link releaseEditorStore} (frame unmount / doc close); the instance —
 * and with it selection, viewport, and any not-yet-confirmed overlay — is
 * retained while anyone still holds it.
 */
export function acquireEditorStore(documentId: Id<"documents">): EditorStoreApi {
  const existingEntry = editorStoreRegistry.get(documentId);
  if (existingEntry !== undefined) {
    existingEntry.referenceCount += 1;
    return existingEntry.store;
  }
  const store = createEditorStore();
  editorStoreRegistry.set(documentId, { store, referenceCount: 1 });
  return store;
}

/*
  Drop one reference; the last release detaches and evicts the instance.
*/
export function releaseEditorStore(documentId: Id<"documents">): void {
  const entry = editorStoreRegistry.get(documentId);
  if (entry === undefined) {
    return;
  }
  entry.referenceCount -= 1;
  if (entry.referenceCount > 0) {
    return;
  }
  editorStoreRegistry.delete(documentId);
  /*
    Clears gesture timers and document-scoped state; the detached instance
    is then garbage-collectable once its subscribers unhook.
  */
  entry.store.getState().resetDocumentState();
}

/*
  Peek without taking a reference (null when no frame holds the document).
*/
export function peekEditorStore(documentId: Id<"documents">): EditorStoreApi | null {
  return editorStoreRegistry.get(documentId)?.store ?? null;
}

/*
  ---------------------------------------------------------------------------
  The ACTIVE instance + the compatibility hook
  ---------------------------------------------------------------------------
*/

/*
  The active editor store: the instance bound to the authoritative `?doc=`
  URL. Held in a tiny swappable store so hook consumers re-render when the
  lifecycle owner (StudioShell) swaps instances on a draft switch. Starts
  with a detached default instance — exactly the old singleton's boot state.
*/
const activeEditorStoreHolder = createStore<{ store: EditorStoreApi }>(() => ({
  store: createEditorStore(),
}));

/*
  The instance currently bound to the URL's ?doc= (always non-null).
*/
export function getActiveEditorStore(): EditorStoreApi {
  return activeEditorStoreHolder.getState().store;
}

/*
  Swap the active instance (lifecycle owner only — the ?doc= URL is authoritative).
*/
export function setActiveEditorStore(store: EditorStoreApi): void {
  if (activeEditorStoreHolder.getState().store !== store) {
    activeEditorStoreHolder.setState({ store });
  }
}

/**
 * Scope a subtree (one draft frame) to a specific store instance. Consumers
 * inside it read THAT document's state through {@link useEditorStore};
 * consumers outside any provider read the active instance.
 */
const EditorStoreContext = createContext<EditorStoreApi | null>(null);
export const EditorStoreProvider = EditorStoreContext.Provider;

/*
  The historical consumer surface, preserved: a selector hook that also
  carries getState/subscribe statics. Hook reads resolve against the nearest
  EditorStoreProvider, falling back to the active instance; the statics
  always target the ACTIVE instance (imperative call sites all mean "the
  document the studio is editing").
*/
export function useEditorStore<SelectedValue>(
  selector: (state: EditorState) => SelectedValue,
): SelectedValue {
  const contextStore = useContext(EditorStoreContext);
  const activeStore = useStore(activeEditorStoreHolder, (holder) => holder.store);
  return useStore(contextStore ?? activeStore, selector);
}

useEditorStore.getState = (): EditorState => getActiveEditorStore().getState();

/**
 * The store INSTANCE a component is scoped to: the nearest
 * {@link EditorStoreProvider}'s instance, falling back to the active one.
 * For imperative reads/writes from callbacks that must target the document
 * of the FRAME they render in (multi-frame editing) — the static
 * `useEditorStore.getState()` always targets the ACTIVE instance and is
 * wrong inside a non-active frame's subtree.
 */
export function useEditorStoreApi(): EditorStoreApi {
  const contextStore = useContext(EditorStoreContext);
  const activeStore = useStore(activeEditorStoreHolder, (holder) => holder.store);
  return contextStore ?? activeStore;
}

useEditorStore.setState = (partial: Partial<EditorState>): void => {
  getActiveEditorStore().setState(partial);
};

/*
  Subscribe to the ACTIVE instance, surviving instance swaps: when the
  lifecycle owner swaps the active store (draft switch), the subscription
  transparently re-attaches to the new instance — matching the old
  singleton's "one subscription across draft switches" behavior that
  use-persona-advisors and use-suggestions rely on.
*/
useEditorStore.subscribe = (
  listener: (state: EditorState, previousState: EditorState) => void,
): (() => void) => {
  let unsubscribeFromStore = getActiveEditorStore().subscribe(listener);
  const unsubscribeFromHolder = activeEditorStoreHolder.subscribe((holder) => {
    unsubscribeFromStore();
    unsubscribeFromStore = holder.store.subscribe(listener);
  });
  return () => {
    unsubscribeFromHolder();
    unsubscribeFromStore();
  };
};

/*
  Dev-only escape hatch so in-browser verification (agents, debugging) can
  inspect the pending overlay and document without going through React.
*/
declare global {
  interface Window {
    __flockEditorStore?: typeof useEditorStore;
  }
}
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  window.__flockEditorStore = useEditorStore;
}

/*
  Selector: can history.undo do anything for this author? (server-derived)
*/
export const selectCanUndo = (state: EditorState): boolean => state.canUndo;

/*
  Selector: can history.redo do anything for this author? (server-derived)
*/
export const selectCanRedo = (state: EditorState): boolean => state.canRedo;
