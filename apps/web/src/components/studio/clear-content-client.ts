import {
  applyOperations,
  buildClearContentOperations,
  isBrandLogoBlock,
  ROOT_BLOCK_ID,
  type BlockId,
  type EmailDocument,
  type Operation,
} from "@flock/email-sdk";
import type { DispatchBatchOptions } from "@/lib/editor-store";
import { isSampleImageSrc } from "./add-blocks/preview-image-fill";
import type { BrandLogoSource } from "./block-defaults";
import { isLogoSlot } from "./chat/agent-image-fill";

/*
  The client half of "clear the content", as plain functions.

  The SDK decides WHAT a clear does (buildClearContentOperations — pure, no
  model call, no network); this module decides how that lands in the editor:
  one batch of ordinary operations through the store's dispatchBatch, so
  every one of them goes down the same validated path as a human dragging a
  slider and shows up in version history like any other edit.

  Deliberately React-free: the app's vitest environment is `node`, so keeping
  the planning, the provenance and the outcome mapping out of the component is
  what makes the cleared / nothing-to-clear / failed paths testable at all.
*/

/*
  ---------------------------------------------------------------------------
  What the user reads
  ---------------------------------------------------------------------------
*/

/*
  The item in a draft's action menu (DraftActionsMenu).
*/
export const CLEAR_CONTENT_ACTION_LABEL = "Clear content";

/*
  The claim card's "Start over" item explains itself with this line.
*/
export const CLEAR_CONTENT_BLURB =
  "Keep this design and start the writing again from scratch.";

/*
  Afterwards: the toast. There is no confirmation step; the toast's Undo puts
  the whole clear back in one go, so the toast also says what stayed.
*/
export const CLEAR_CONTENT_DONE_MESSAGE = "Content cleared";

export const CLEAR_CONTENT_DONE_DESCRIPTION = "Layout, theme and brand stay as they are.";

export const CLEAR_CONTENT_UNDO_ACTION = "Undo";

export const CLEAR_CONTENT_UNDO_FAILED_MESSAGE =
  "We couldn't put the content back. Restore it from History.";

export const CLEAR_CONTENT_NOTHING_MESSAGE =
  "This email is already nothing but placeholders.";

export const CLEAR_CONTENT_FAILED_MESSAGE =
  "We couldn't clear this email just now. Try again.";

/*
  ---------------------------------------------------------------------------
  The store surface this needs
  ---------------------------------------------------------------------------
*/

/*
  The slice of the editor store a clear touches. Structural on purpose — the
  real store satisfies it, and a test can hand in a stub without a Convex
  client, a document, or a React tree.
*/
export interface ClearContentStore {
  /*
    The live document the plan is computed against.
  */
  doc: EmailDocument;
  /*
    The same document as stored (component instances unexpanded).
  */
  storedDoc: EmailDocument;
  /*
    The anonymous session id — the author of the ops, so THEY can undo them.
  */
  authorId: string | null;
  /*
    Applies the whole clear locally and saves it as one batch (the store
    settles any held property gesture first, so the clear is not folded
    into it and the server keeps the local order).
  */
  dispatchBatch: (
    operations: Operation[],
    options: DispatchBatchOptions,
  ) => { isOk: true; ops: Operation[] } | { isOk: false };
}

export type ClearContentOutcome =
  | {
      kind: "cleared";
      /*
        Groups the whole clear as one revertable unit (history.revertBatch).
      */
      batchId: string;
      /*
        How many blocks were rewritten — for the report, not for the user.
      */
      operationCount: number;
      /*
        What puts the email back, newest first, computed against the document
        the clear ran on. The toast's Undo replays these locally so the
        restore shows at once, instead of waiting for the server's revert to
        come back behind the clear's own ops.
      */
      inverseOps: Operation[];
    }
  /*
    The document is already all placeholders: nothing dispatched, no history entry.
  */
  | { kind: "nothing-to-clear" }
  | { kind: "failed"; message: string };

/*
  ---------------------------------------------------------------------------
  Doing it
  ---------------------------------------------------------------------------
*/

/*
  ---------------------------------------------------------------------------
  The logo: the brand's own, never a grey box
  ---------------------------------------------------------------------------
*/

/*
  The SDK keeps only images marked `role: "logo"` (isBrandLogoBlock). But
  every header the agent or the gallery builds (sections/templates/header*),
  and the starter email, write their logo WITHOUT that marker: an image
  alt-texted "<Brand> logo". The SDK plan treats that as a photo and swaps
  it for the 600 x 400 placeholder, which is how an Allbirds draft lost its
  logo to a grey box on Clear content while the brand kit held the real one.

  With a brand logo (useBrandLogo, the same source the Logo preset, the
  section gallery and the agent fill use), every logo slot (isLogoSlot, the
  agent fill's rule) ends the clear showing it:
    - a marked logo with a real picture is left exactly as it is (the SDK
      already skips it);
    - a marked logo still on a sample (placehold.co or blank) takes the
      brand logo;
    - an unmarked logo takes the brand logo AND the `role: "logo"` marker,
      so the next clear, brand propagation and the agents' reviewable-content
      check all recognise it as the logo from now on.
  Without a brand logo nothing changes: the SDK plan is used as it is.

  Other images stay placeholders: a clear strips the pictures on purpose,
  and no brand asset says which product shot belongs in which slot.
*/
function getBlockReadingOrder(document: EmailDocument): Map<BlockId, number> {
  const order = new Map<BlockId, number>();
  const walk = (blockId: BlockId): void => {
    const block = document[blockId];
    if (block === undefined || order.has(blockId)) {
      return;
    }
    order.set(blockId, order.size);
    for (const childId of block.childrenIds as BlockId[]) {
      walk(childId);
    }
  };
  walk(ROOT_BLOCK_ID);
  return order;
}

/*
  The clear's whole plan: the SDK's, with logo slots pointed at the brand
  logo. Pure. Still in reading order, and still empty on a second run.
*/
export function buildClearContentPlan({
  doc,
  brandLogo,
}: {
  doc: EmailDocument;
  brandLogo: BrandLogoSource | null;
}): Operation[] {
  const operations = buildClearContentOperations(doc);
  if (brandLogo === null) {
    return operations;
  }
  const logoOperations = new Map<BlockId, Operation>();
  const order = getBlockReadingOrder(doc);
  for (const blockId of order.keys()) {
    const block = doc[blockId];
    if (block === undefined || block.type !== "image" || !isLogoSlot(block)) {
      continue;
    }
    if (isBrandLogoBlock(block) && !isSampleImageSrc(block.properties.src)) {
      continue;
    }
    const isCurrent =
      isBrandLogoBlock(block) &&
      block.properties.src === brandLogo.src &&
      block.properties.alt === brandLogo.alt;
    if (isCurrent) {
      continue;
    }
    logoOperations.set(blockId, {
      name: "updateBlockProperties",
      blockId,
      properties: { src: brandLogo.src, alt: brandLogo.alt, role: "logo" },
    });
  }
  if (logoOperations.size === 0) {
    return operations;
  }
  const planned = operations.filter(
    (operation) => !("blockId" in operation && logoOperations.has(operation.blockId as BlockId)),
  );
  planned.push(...logoOperations.values());
  const indexOf = (operation: Operation): number =>
    "blockId" in operation ? (order.get(operation.blockId as BlockId) ?? -1) : -1;
  return planned
    .map((operation, position) => ({ operation, position }))
    .sort((a, b) => indexOf(a.operation) - indexOf(b.operation) || a.position - b.position)
    .map(({ operation }) => operation);
}

/*
  Batch id prefix, so a clear is recognizable in the op log's provenance.
*/
export const CLEAR_CONTENT_BATCH_PREFIX = "clear-content";

export function createClearContentBatchId(newId: () => string = () => crypto.randomUUID()): string {
  return `${CLEAR_CONTENT_BATCH_PREFIX}:${newId()}`;
}

export interface ClearContentInput {
  store: ClearContentStore;
  /*
    Groups every op of this clear. Generate with createClearContentBatchId.
  */
  batchId: string;
  /*
    The canvas brand's logo (useBrandLogo), or null when there is none: logo
    slots then fall back to the SDK's own rule (see buildClearContentPlan).
  */
  brandLogo?: BrandLogoSource | null;
}

/*
  Clear the connected document: plan, then dispatch the whole plan under one
  batch id.

  Provenance is the honest one — `author: "user"`, `caller: "frontend"`, the
  session's own authorId — because a human clicked a button. That also puts
  every op in that human's own undo stack.

  The batch id is what makes the whole clear ONE thing to take back: the
  surface hands it to the store's `revertBatchOptimistically` (history.revertBatch),
  which applies every inverse newest-first, all-or-nothing, in a single
  server call. Per-op undo still works too — this only adds the one-click way.

  All-or-nothing intent: the plan is dry-run against the live document before
  anything is dispatched, so a plan that cannot apply produces no partial
  clear. (A dispatch that fails after that is already impossible in practice —
  the same pure apply engine just accepted it — but the batch id means even
  that case stays revertable as one unit.)
*/
export function clearContent({
  store,
  batchId,
  brandLogo = null,
}: ClearContentInput): ClearContentOutcome {
  const operations = buildClearContentPlan({ doc: store.doc, brandLogo });
  if (operations.length === 0) {
    return { kind: "nothing-to-clear" };
  }
  /*
    Dry-run the whole plan against the live document first, so a plan that
    cannot apply leaves the email untouched instead of half-cleared.
  */
  const plan = applyOperations(store.doc, operations);
  if (!plan.isOk) {
    return { kind: "failed", message: CLEAR_CONTENT_FAILED_MESSAGE };
  }
  /*
    One save for the whole clear. Sent per block, a 24-block clear was 24
    mutations that one client runs one after another (about ten seconds on
    production), and Undo and the next edit queued behind all of them.
  */
  const storedBefore = store.storedDoc;
  const result = store.dispatchBatch(operations, {
    caller: "frontend",
    author: "user",
    authorId: store.authorId ?? "local",
    batchId,
    /*
      The placeholders came from no editor: a block that was opened before
      has a live sync doc still holding the old words, and the editor would
      reopen with them (and save them back on close) unless the server
      overwrites it too.
    */
    shouldForceTextSyncDocs: true,
  });
  if (!result.isOk) {
    return { kind: "failed", message: CLEAR_CONTENT_FAILED_MESSAGE };
  }
  /*
    The revert replays inverses of what was SAVED: for a block inside a
    component instance that is an override, not the plan's own op. Without
    components the saved ops are the plan and this is the plan's inverses.
  */
  const saved = applyOperations(storedBefore, result.ops);
  return {
    kind: "cleared",
    batchId,
    operationCount: operations.length,
    inverseOps: saved.isOk ? saved.inverses : plan.inverses,
  };
}
