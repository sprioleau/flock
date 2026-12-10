"use client";

import { useConvex } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { Operation } from "@flock/email-sdk";
import { toast } from "@/components/ui/toast";
import { peekEditorStore, type EditorStoreApi } from "@/lib/editor-store";
import { useBrandLogo } from "./brand-kit/useBrandLogo";
import {
  clearContent,
  createClearContentBatchId,
  CLEAR_CONTENT_DONE_DESCRIPTION,
  CLEAR_CONTENT_DONE_MESSAGE,
  CLEAR_CONTENT_FAILED_MESSAGE,
  CLEAR_CONTENT_NOTHING_MESSAGE,
  CLEAR_CONTENT_UNDO_ACTION,
  CLEAR_CONTENT_UNDO_FAILED_MESSAGE,
} from "./clear-content-client";

/*
  "Clear content": one click that turns ONE draft into a skeleton you can
  write again. Every heading, paragraph, button, link, code snippet and image
  becomes placeholder content, while the layout, the theme and the brand logo
  stay exactly where they are. A logo slot ends on the canvas brand's logo
  (useBrandLogo) when the brand kit has one. clear-content-client.ts holds the plan and the
  dispatch; this hook aims it at a draft and owns the toast.

  WHERE IT LIVES: in each draft's action menu (DraftActionsMenu: the title
  bar's ⋯ and the right-click menu on a draft), because a clear acts on one
  draft and that menu is where a draft's own actions are. The claim card's
  "Start over" item (ClaimCanvasCta) uses it too, on the active draft.

  WHICH DRAFT: the one named, never "whatever is active". The clear runs
  against that draft's own editor store (every live frame holds one in the
  registry). A draft without a live store yet, a sibling preview past the
  live-editor cap, is activated first, which gives it one, and the clear
  waits for that store to connect.

  NO CONFIRMATION, AN UNDO INSTEAD: the toast carries Undo, which reverts the
  clear's whole batch in one server call (history.revertBatch, the same call
  the chat panel's turn revert uses). It is sent on the same Convex client
  that sent the clear's ops, and one client's mutations run in order, so the
  revert always sees the whole clear. It only fails if someone else has
  edited those blocks since; the toast then says so and History still holds
  the version from before the clear.

  UNDO SHOWS AT ONCE: a clear is one mutation per block, and those run one
  after another, so on production the revert waits seconds for its turn.
  The draft's store replays the clear's inverse ops locally the moment Undo
  is clicked (revertBatchOptimistically) and lets the server catch up; if the
  revert then fails, the store drops the restore and the toast says so.
*/

const STORE_READY_TIMEOUT_MS = 10_000;
const STORE_READY_POLL_MS = 50;
const CLEARED_TOAST_DURATION_MS = 10_000;

function getReadyEditorStore(documentId: Id<"documents">): EditorStoreApi | null {
  const store = peekEditorStore(documentId);
  if (store === null) {
    return null;
  }
  const state = store.getState();
  return state.isDocumentReady && state.documentId === documentId ? store : null;
}

function waitForReadyEditorStore(documentId: Id<"documents">): Promise<EditorStoreApi | null> {
  const startedAtMs = Date.now();
  return new Promise((resolve) => {
    function check(): void {
      const store = getReadyEditorStore(documentId);
      if (store !== null || Date.now() - startedAtMs > STORE_READY_TIMEOUT_MS) {
        resolve(store);
        return;
      }
      window.setTimeout(check, STORE_READY_POLL_MS);
    }
    check();
  });
}

/*
  A macrotask: long enough for React to unmount an inline text editor that
  stopTextEditing just closed, so its session commit lands before the clear.
*/
function waitForRender(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

export function useClearDraftContent() {
  const convexClient = useConvex();
  const brandLogo = useBrandLogo();

  async function undoClear({
    documentId,
    batchId,
    authorId,
    inverseOps,
  }: {
    documentId: Id<"documents">;
    batchId: string;
    authorId: string;
    inverseOps: Operation[];
  }): Promise<void> {
    const store = getReadyEditorStore(documentId);
    if (store !== null) {
      const result = await store.getState().revertBatchOptimistically({ batchId, inverseOps });
      if (!result.isOk) {
        console.error("revert clear content failed", result.message);
        toast.error(CLEAR_CONTENT_UNDO_FAILED_MESSAGE);
      }
      return;
    }
    /*
      The draft no longer has a live editor store, so there is nothing on
      screen to restore early: just revert on the server.
    */
    try {
      const result = await convexClient.mutation(api.history.revertBatch, {
        documentId,
        batchId,
        authorId,
      });
      if (!result.isOk) {
        toast.error(CLEAR_CONTENT_UNDO_FAILED_MESSAGE);
      }
    } catch (error: unknown) {
      console.error("revert clear content failed", error);
      toast.error(CLEAR_CONTENT_UNDO_FAILED_MESSAGE);
    }
  }

  async function clearDraftContent({
    documentId,
    activateDraft,
  }: {
    documentId: Id<"documents">;
    /*
      Called when the draft has no connected editor store yet.
    */
    activateDraft?: (documentId: Id<"documents">) => void;
  }): Promise<void> {
    if (getReadyEditorStore(documentId) === null) {
      activateDraft?.(documentId);
    }
    const store = await waitForReadyEditorStore(documentId);
    if (store === null) {
      toast.error(CLEAR_CONTENT_FAILED_MESSAGE);
      return;
    }
    if (store.getState().editingBlockId !== null) {
      store.getState().stopTextEditing();
      await waitForRender();
    }
    const state = store.getState();
    const outcome = clearContent({
      store: state,
      batchId: createClearContentBatchId(),
      brandLogo,
    });
    if (outcome.kind === "nothing-to-clear") {
      toast.info(CLEAR_CONTENT_NOTHING_MESSAGE);
      return;
    }
    if (outcome.kind === "failed") {
      toast.error(outcome.message);
      return;
    }
    const authorId = state.authorId ?? "local";
    toast.success(CLEAR_CONTENT_DONE_MESSAGE, {
      description: CLEAR_CONTENT_DONE_DESCRIPTION,
      durationMs: CLEARED_TOAST_DURATION_MS,
      action: {
        label: CLEAR_CONTENT_UNDO_ACTION,
        onClick: () =>
          void undoClear({
            documentId,
            batchId: outcome.batchId,
            authorId,
            inverseOps: outcome.inverseOps,
          }),
      },
    });
  }

  return clearDraftContent;
}
