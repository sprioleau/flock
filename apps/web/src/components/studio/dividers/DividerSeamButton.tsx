"use client";

import { SlashIcon } from "lucide-react";
import { buildCanvasInsertDividerOperation } from "@/lib/dividers/divider-editing";
import { useEditorStore, useEditorStoreApi } from "@/lib/editor-store";

/*
  The canvas's way in to section dividers: hovering the seam between two
  sections shows a small "Divider" pill on it, and a click puts a divider
  there, colored from the two sections and in the style of the email's
  other dividers, then selects it so the divider editor opens.

  The seam itself takes no height: the hover strip straddles the two
  sections, so the email on the canvas stays exactly the email.
*/
export function DividerSeamButton({ afterSectionId }: { afterSectionId: string }) {
  const dispatch = useEditorStore((state) => state.dispatch);
  const selectBlock = useEditorStore((state) => state.selectBlock);
  const editorStoreApi = useEditorStoreApi();

  return (
    <div className="relative h-0" data-divider-seam={afterSectionId}>
      <div className="group/seam absolute inset-x-0 -top-2 z-20 flex h-4 items-center justify-center">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-primary/70 opacity-0 transition-opacity group-hover/seam:opacity-100"
        />
        <button
          type="button"
          className="relative flex h-6 items-center gap-1 rounded-full border bg-background px-2.5 text-xs font-medium text-foreground opacity-0 shadow-sm transition-opacity group-hover/seam:opacity-100 hover:bg-accent focus-visible:opacity-100"
          aria-label="Add a section divider here"
          onClick={(event) => {
            event.stopPropagation();
            const op = buildCanvasInsertDividerOperation({ doc: editorStoreApi.getState().doc, afterSectionId });
            if (op === null) {
              return;
            }
            const result = dispatch(op);
            if (result.isOk) {
              selectBlock(op.children?.[0]?.id ?? op.section.id);
            }
          }}
        >
          <SlashIcon className="size-3" aria-hidden />
          Divider
        </button>
      </div>
    </div>
  );
}
