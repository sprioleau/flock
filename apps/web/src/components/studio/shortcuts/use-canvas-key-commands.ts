"use client";

import { useEffect } from "react";
import { deleteBlockAndReselect } from "@/lib/block-deletion";
import { getActiveEditorStore } from "@/lib/editor-store";
import { scrollBlockIntoView } from "../add-blocks/scroll-block-into-view";
import { getCanvasKeyCommand } from "./canvas-key-commands";

/*
  Keeps keys on the canvas after a delete: the removed block may have held
  focus (a button block renders a real link), and a focus that fell to a
  detached node or the body moves back to the frames surface so the next
  Delete has somewhere to land.
*/
function keepFocusOnCanvas(): void {
  /*
    One frame later: React removes the block's DOM after the store update.
  */
  requestAnimationFrame(() => {
    const activeElement = document.activeElement;
    const isFocusLost =
      activeElement === null || activeElement === document.body || !activeElement.isConnected;
    if (!isFocusLost) {
      return;
    }
    document.querySelector<HTMLElement>("[data-frames-scroller]")?.focus({ preventScroll: true });
  });
}

/*
  Binds the canvas editing keys on the window for the ACTIVE draft's store.
  The key is consumed (preventDefault) only when the canvas answers it:
  never while the inline text editor is open (it keeps its own text undo),
  and Delete only with a block selected.
*/
export function useCanvasKeyCommands(): void {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      const command = getCanvasKeyCommand(event);
      if (command === null) {
        return;
      }
      const state = getActiveEditorStore().getState();
      if (state.editingBlockId !== null) {
        return;
      }
      if (command === "deleteBlock") {
        const { selectedBlockId } = state;
        if (selectedBlockId === null || !deleteBlockAndReselect({ state, blockId: selectedBlockId })) {
          return;
        }
        event.preventDefault();
        const nextSelectedBlockId = getActiveEditorStore().getState().selectedBlockId;
        if (nextSelectedBlockId !== null) {
          scrollBlockIntoView(nextSelectedBlockId);
        }
        keepFocusOnCanvas();
        return;
      }
      event.preventDefault();
      if (command === "undo" && state.canUndo) {
        void state.undo();
      } else if (command === "redo" && state.canRedo) {
        void state.redo();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
