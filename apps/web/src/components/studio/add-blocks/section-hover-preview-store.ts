"use client";

import { create } from "zustand";
import { getActiveEditorStore } from "@/lib/editor-store";

/*
  The section gallery's hover preview: which catalog template the user is
  pointing at (or keyboard-focusing), so the ACTIVE draft's canvas can show
  it inline as a ghost. Client-only UI state, deliberately outside the
  editor store — it never dispatches, never enters the op log or undo
  history, and never reaches presence or sync.

  Timing: a short intent delay before showing keeps the ghost from flashing
  while the pointer merely passes over tiles, and a short grace before
  clearing lets the pointer move tile to tile without the ghost blinking out
  in between.
*/
export interface SectionHoverPreview {
  templateId: string;
  /*
    The document whose canvas shows the ghost: the active one at hover time.
  */
  documentId: string | null;
}

interface SectionHoverPreviewState {
  preview: SectionHoverPreview | null;
}

export const useSectionHoverPreviewStore = create<SectionHoverPreviewState>()(() => ({
  preview: null,
}));

export const SHOW_PREVIEW_DELAY_MS = 120;
export const CLEAR_PREVIEW_GRACE_MS = 80;

let pendingShowTimer: ReturnType<typeof setTimeout> | null = null;
let pendingClearTimer: ReturnType<typeof setTimeout> | null = null;

function cancelPendingTimers(): void {
  if (pendingShowTimer !== null) {
    clearTimeout(pendingShowTimer);
    pendingShowTimer = null;
  }
  if (pendingClearTimer !== null) {
    clearTimeout(pendingClearTimer);
    pendingClearTimer = null;
  }
}

/*
  Pointer entered or focus landed on a template tile.
*/
export function requestSectionHoverPreview(templateId: string): void {
  cancelPendingTimers();
  const current = useSectionHoverPreviewStore.getState().preview;
  const documentId = getActiveEditorStore().getState().documentId;
  if (current !== null && current.templateId === templateId && current.documentId === documentId) {
    return;
  }
  /*
    Already previewing another tile: swap at once, the user is browsing.
  */
  const delayMs = current === null ? SHOW_PREVIEW_DELAY_MS : 0;
  const show = (): void => {
    pendingShowTimer = null;
    useSectionHoverPreviewStore.setState({ preview: { templateId, documentId } });
  };
  if (delayMs === 0) {
    show();
    return;
  }
  pendingShowTimer = setTimeout(show, delayMs);
}

/*
  Pointer left or focus moved off a template tile.
*/
export function releaseSectionHoverPreview(): void {
  if (pendingShowTimer !== null) {
    clearTimeout(pendingShowTimer);
    pendingShowTimer = null;
  }
  if (pendingClearTimer !== null) {
    return;
  }
  pendingClearTimer = setTimeout(() => {
    pendingClearTimer = null;
    useSectionHoverPreviewStore.setState({ preview: null });
  }, CLEAR_PREVIEW_GRACE_MS);
}

/*
  Drag start, click-to-add, or the gallery closing: the ghost goes now.
*/
export function clearSectionHoverPreview(): void {
  cancelPendingTimers();
  if (useSectionHoverPreviewStore.getState().preview !== null) {
    useSectionHoverPreviewStore.setState({ preview: null });
  }
}
