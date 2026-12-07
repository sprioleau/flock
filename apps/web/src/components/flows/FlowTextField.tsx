"use client";

import { useRef, useState } from "react";
import type { FlowNode } from "@flock/flows";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useFlowEditor } from "./flow-editor-context";

/*
  A Text node's copy or a Prompt node's instruction. Used on the canvas card
  and in the properties panel; both save through the same action, so typing
  in one shows up in the other.
*/

const TEXT_SAVE_DELAY_MS = 500;

export function FlowTextField({ node, className }: { node: FlowNode; className?: string }) {
  const { updateNodeData } = useFlowEditor();
  const isPrompt = node.kind === "prompt";
  const serverText = node.kind === "text" ? node.data.text : node.kind === "prompt" ? node.data.instruction : "";
  const [draftText, setDraftText] = useState(serverText);
  const [isEditing, setIsEditing] = useState(false);
  const [lastServerText, setLastServerText] = useState(serverText);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /*
    Adopt text that changed elsewhere (the other editor, an agent, another
    tab) unless the person is typing in this box right now.
  */
  if (serverText !== lastServerText) {
    setLastServerText(serverText);
    if (!isEditing) {
      setDraftText(serverText);
    }
  }

  function save(text: string) {
    if (saveTimer.current !== null) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (text !== serverText) {
      void updateNodeData({ nodeId: node.id, patch: isPrompt ? { instruction: text } : { text } });
    }
  }

  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {isPrompt ? "Instruction" : "Text"}
      <Textarea
        className={cn("nodrag nowheel text-sm text-foreground", className)}
        value={draftText}
        placeholder={
          isPrompt
            ? "Write a subject line from the inputs. Use {name} for a variable."
            : "Paste a brief or write copy. Use {name} for a variable."
        }
        onFocus={() => setIsEditing(true)}
        onChange={(event) => {
          const text = event.target.value;
          setDraftText(text);
          if (saveTimer.current !== null) {
            clearTimeout(saveTimer.current);
          }
          saveTimer.current = setTimeout(() => save(text), TEXT_SAVE_DELAY_MS);
        }}
        onBlur={() => {
          setIsEditing(false);
          save(draftText);
        }}
      />
    </label>
  );
}
