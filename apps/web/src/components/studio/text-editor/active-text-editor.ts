"use client";

import { useSyncExternalStore } from "react";
import type { Editor } from "@tiptap/core";

/*
  The text block whose inline editor is open, and its Tiptap editor, so the
  property panel can style the live selection (the font size field) the same
  way the inline toolbar does: through the editor, as part of the open
  session, never as a store op the session commit would overwrite.

  One editor is open at a time (editingBlockId is single-valued).
*/

export interface ActiveTextEditor {
  blockId: string;
  editor: Editor;
}

let active: ActiveTextEditor | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function setActiveTextEditor(next: ActiveTextEditor): void {
  active = next;
  emit();
}

/*
  Clears only when `editor` is still the registered one, so a closing editor
  cannot unregister the editor that replaced it.
*/
export function clearActiveTextEditor(editor: Editor): void {
  if (active?.editor === editor) {
    active = null;
    emit();
  }
}

export function getActiveTextEditor(): ActiveTextEditor | null {
  return active;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/*
  The open editor for `blockId`, or null when that block is not being edited.
*/
export function useActiveTextEditor(blockId: string): Editor | null {
  const current = useSyncExternalStore(subscribe, getActiveTextEditor, () => null);
  return current !== null && current.blockId === blockId && !current.editor.isDestroyed ? current.editor : null;
}

/*
  Marks UI outside the editor that works on the open editor (the panel's
  font size field). A pointerdown inside it does not close the session.
*/
export const TEXT_EDITOR_COMPANION_ATTRIBUTE = "data-text-editor-companion";

export function getIsInTextEditorCompanion(target: Node): boolean {
  const element = target instanceof Element ? target : target.parentElement;
  return element?.closest(`[${TEXT_EDITOR_COMPANION_ATTRIBUTE}]`) != null;
}
