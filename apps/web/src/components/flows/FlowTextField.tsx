"use client";

import { useRef, useState } from "react";
import { isSourceNode, type FlowNode } from "@flock/flows";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useFlowEditor } from "./flow-editor-context";

/*
  A Text node's editable text: the copy itself on a source node, or the
  instruction on a node that generates. Used on the canvas card and in the
  properties panel; both save through the same action, so typing in one
  shows up in the other.
*/

const TEXT_SAVE_DELAY_MS = 500;

export function FlowTextField({ node, className }: { node: FlowNode; className?: string }) {
  const { graph, dispatch } = useFlowEditor();
  const isSource = isSourceNode({ graph, nodeId: node.id });
  const serverText = node.kind === "text" ? node.data.text : "";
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
      void dispatch({ name: "updateNodeData", input: { id: node.id, data: { text } } });
    }
  }

  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {isSource ? "Text" : "Instruction"}
      <Textarea
        className={cn("nodrag nowheel text-sm text-foreground", className)}
        value={draftText}
        placeholder={isSource ? "Paste a brief or write copy" : "Write a subject line from the inputs"}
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
