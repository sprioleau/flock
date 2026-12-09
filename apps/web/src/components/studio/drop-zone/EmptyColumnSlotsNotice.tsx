"use client";

import { useState } from "react";
import { Columns2Icon } from "lucide-react";
import { findEmptyColumnIds, type BlockId } from "@flock/email-sdk";
import { Button } from "@/components/ui/button";
import { useEditorStore, type EditorState } from "@/lib/editor-store";
import { scrollBlockIntoView } from "../add-blocks/scroll-block-into-view";
import { describeEmptyColumnSlots } from "./empty-column-drop-zone";

/*
  Select the draft's first empty column slot so the user can fill or delete
  it. Returns the selected id, or null when the draft has no empty slots.
*/
export function selectFirstEmptyColumn(state: Pick<EditorState, "doc" | "selectBlock">): BlockId | null {
  const firstId = findEmptyColumnIds(state.doc)[0] ?? null;
  if (firstId !== null) {
    state.selectBlock(firstId);
  }
  return firstId;
}

/*
  The send and export warning for empty column slots, shown above the send
  button. It warns and never blocks: export strips empty slots, so the email
  still sends, just without them. Like the pre-send review, it reads the
  ACTIVE draft once per open (the document cannot change while the dialog
  is up).
*/
export function EmptyColumnSlotsNotice({
  onBeforeReveal,
}: {
  /*
    Runs before the slot is selected, e.g. to close the dialog covering it.
  */
  onBeforeReveal?: () => void;
}) {
  const [emptyCount] = useState(() => findEmptyColumnIds(useEditorStore.getState().doc).length);
  const message = describeEmptyColumnSlots(emptyCount);
  if (message === null) {
    return null;
  }
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="flex items-start gap-1.5 text-foreground">
        <Columns2Icon className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
        {message}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0"
        onClick={() => {
          onBeforeReveal?.();
          const state = useEditorStore.getState();
          const selectedId = selectFirstEmptyColumn(state);
          if (selectedId !== null) {
            scrollBlockIntoView({ blockId: selectedId, documentId: state.documentId });
          }
        }}
      >
        {emptyCount === 1 ? "Show slot" : "Show first slot"}
      </Button>
    </div>
  );
}
