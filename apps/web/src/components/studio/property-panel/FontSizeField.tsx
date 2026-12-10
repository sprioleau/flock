"use client";

import { useEffect, useId, useRef } from "react";
import { useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import type { TextBlock } from "@flock/email-sdk";
import { Label } from "@/components/ui/label";
import { NumberInput } from "@/components/ui/number-input";
import {
  TEXT_EDITOR_COMPANION_ATTRIBUTE,
  useActiveTextEditor,
} from "@/components/studio/text-editor/active-text-editor";
import { useCommitText, useEndCoalescing } from "./usePanelDispatch";
import {
  applyFontSizeToTextDoc,
  FONT_SIZE_RANGE,
  proseMirrorFontSizeRuns,
  summarizeFontSize,
  textDocFontSizeRuns,
  type FontSizeSummary,
} from "./text-font-size";

/*
  Font size in the text panel's Typography group (see text-font-size.ts for
  why it is a textStyle mark). With the block's inline editor open and text
  selected, it reads and sets the selection's size through the editor, as
  the toolbar's size chips do; otherwise it covers the whole block.

  The field is a text-editor companion: a pointerdown on it does not close
  the open editor, and it registers as one of the editor's focus scopes
  (React Email's FocusScopes extension), so moving focus into it is not an
  editor blur. Without that, the blur clears the selection to the doc start
  and the size would land on the whole block instead of the selected text.
*/

interface FocusScopesStorage {
  registerScope: (element: HTMLElement | null) => void;
  unregisterScope: (element: HTMLElement | null) => void;
}

function getFocusScopes(editor: Editor): FocusScopesStorage | undefined {
  return (editor.storage as unknown as { focusScope?: FocusScopesStorage }).focusScope;
}

interface EditorSizeState {
  hasSelection: boolean;
  summary: FontSizeSummary | null;
}

function readEditorSizeState(editor: Editor | null): EditorSizeState | null {
  if (editor === null || editor.isDestroyed) {
    return null;
  }
  const { selection, doc } = editor.state;
  const hasSelection = !selection.empty;
  const runs = hasSelection
    ? proseMirrorFontSizeRuns(doc, { from: selection.from, to: selection.to })
    : proseMirrorFontSizeRuns(doc, { from: 0, to: doc.content.size });
  return { hasSelection, summary: runs.length === 0 ? null : summarizeFontSize(runs) };
}

export function FontSizeField({ block, helpText }: { block: TextBlock; helpText?: string }) {
  const inputId = useId();
  const editor = useActiveTextEditor(block.id);
  const commitText = useCommitText(block.id);
  const endCoalescing = useEndCoalescing();
  const containerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = containerRef.current;
    const focusScopes = editor === null ? undefined : getFocusScopes(editor);
    if (editor === null || element === null || focusScopes === undefined) {
      return;
    }
    focusScopes.registerScope(element);
    return () => {
      if (!editor.isDestroyed) {
        focusScopes.unregisterScope(element);
      }
    };
  }, [editor]);
  const editorState = useEditorState({ editor, selector: ({ editor: instance }) => readEditorSizeState(instance) });

  const summary = editorState?.summary ?? summarizeFontSize(textDocFontSizeRuns(block.properties.text));
  const hasSelection = editorState?.hasSelection === true;
  const isEditing = editor !== null;

  const apply = (fontSize: number | undefined) => {
    if (editor !== null && !editor.isDestroyed) {
      const { empty, from, to } = editor.state.selection;
      let chain = editor.chain();
      if (empty) {
        chain = chain.selectAll();
      }
      chain = fontSize === undefined ? chain.unsetFontSize() : chain.setFontSize(`${fontSize}px`);
      if (empty) {
        chain = chain.setTextSelection({ from, to });
      }
      chain.run();
      return;
    }
    commitText(applyFontSizeToTextDoc(block.properties.text, fontSize));
  };

  return (
    <div ref={containerRef} className="space-y-1.5" data-slot="panel-field" {...{ [TEXT_EDITOR_COMPANION_ATTRIBUTE]: "" }}>
      <Label htmlFor={inputId} title={helpText} className="text-xs text-muted-foreground">
        Font size
        {hasSelection && <span className="font-normal text-muted-foreground/80">· selection</span>}
      </Label>
      <NumberInput
        id={inputId}
        value={summary.value}
        isClearable
        min={FONT_SIZE_RANGE.min}
        max={FONT_SIZE_RANGE.max}
        step={1}
        unit="px"
        placeholder={summary.effective === undefined ? "Mixed" : String(summary.effective)}
        fallbackValue={summary.effective ?? summary.largest}
        stepperLabel="font size"
        /*
          In the open editor every change is part of the editing session, so
          it tracks live. On the stored block each change is an undo step, so
          typing settles first (blur or Enter); steppers apply at once.
        */
        commitMode={isEditing ? "live" : "settled"}
        onValueChange={apply}
        onGestureEnd={endCoalescing}
        data-testid="text-font-size-input"
      />
    </div>
  );
}
