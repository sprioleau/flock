"use client";

import { Redo2Icon, Undo2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { selectCanRedo, selectCanUndo, useEditorStore } from "@/lib/editor-store";
import { ShortcutKbd } from "../shortcuts/ShortcutKbd";

/*
  Undo and redo share one space: two ghost icons with no gap, read as one
  control. `trailing` is where the History icon sits while the toolbar has
  room for it, so everything on the history spine stays together and
  History stays quiet (owner: History is deprioritized).
*/
export function UndoRedoGroup({ trailing }: { trailing?: React.ReactNode }) {
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const canUndo = useEditorStore(selectCanUndo);
  const canRedo = useEditorStore(selectCanRedo);

  return (
    <div role="group" aria-label="Undo and redo" className="flex shrink-0 items-center">
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Undo"
                disabled={!canUndo}
                onClick={() => void undo()}
              />
            }
          >
            <Undo2Icon />
          </TooltipTrigger>
          <TooltipContent side="bottom" className="flex items-center gap-1.5">
            Undo <ShortcutKbd shortcutId="undo" />
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Redo"
                disabled={!canRedo}
                onClick={() => void redo()}
              />
            }
          >
            <Redo2Icon />
          </TooltipTrigger>
          <TooltipContent side="bottom" className="flex items-center gap-1.5">
            Redo <ShortcutKbd shortcutId="redo" />
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {trailing}
    </div>
  );
}
