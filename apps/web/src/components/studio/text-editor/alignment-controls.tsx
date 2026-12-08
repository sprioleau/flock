"use client";

import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  useBubbleMenuContext,
} from "@react-email/editor/ui";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { useCallback, useRef, type ReactNode } from "react";
import type { TextAlign } from "@flock/email-sdk";
import { SpanControlShell } from "./span-style-controls";

/*
  Per-paragraph alignment controls for the inline-editor bubble menu.

  These drive the official TextAlign extension's `textAlign` node attr on the
  selection's paragraph/heading nodes (text-block-extensions) — NOT a
  block-property op: per-node alignment is content-level formatting that
  rides the prosemirror-sync step pipeline and the session's one `updateText`
  op, exactly like marks. The block's own properties.textAlign (property
  panel) stays the default; a node attr overrides it for that node only.

  Resend's pre-wired BubbleMenu.Align* buttons are NOT used: they are bound
  to Resend's `alignment` attr (its AlignmentAttribute extension, disabled in
  our schema). The control composes the same BubbleMenuItem primitive (via
  SpanControlShell), so the look
  (and the --re-*→shadcn contrast remap in inline-text-editor.css) matches
  the B/I/U/S buttons for free.

  Toggle semantics: clicking the active alignment clears the attr back to
  null — "inherit the block's alignment" — so no lit button means inherited.
  isActive only matches explicit attrs, never the inherited value.
*/

/*
  The node types carrying the textAlign attr (TextAlign `types` option).
*/
const ALIGNABLE_NODE_TYPES = ["heading", "paragraph"] as const;

/*
  `toggleTextAlign(align)`, spelled with core-typed commands. The TextAlign
  extension's own commands are typed via a `declare module "@tiptap/core"`
  augmentation that the typescript6/native checker merges unreliably
  (toggleTextAlign intermittently "does not exist on ChainedCommands"), so
  this mirrors the extension's implementation — updateAttributes /
  resetAttributes per type — which is what setTextAlign/unsetTextAlign do.
*/
function toggleNodeTextAlign(editor: Editor, align: TextAlign): void {
  const isActive = editor.isActive({ textAlign: align });
  const chain = editor.chain().focus();
  for (const nodeType of ALIGNABLE_NODE_TYPES) {
    if (isActive) {
      chain.resetAttributes(nodeType, "textAlign");
    } else {
      chain.updateAttributes(nodeType, { textAlign: align });
    }
  }
  chain.run();
}

const ALIGNMENT_OPTIONS: ReadonlyArray<{
  align: TextAlign;
  label: string;
  icon: ReactNode;
}> = [
  { align: "left", label: "Left", icon: <AlignLeftIcon /> },
  { align: "center", label: "Center", icon: <AlignCenterIcon /> },
  { align: "right", label: "Right", icon: <AlignRightIcon /> },
];

/*
  The option the arrow keys land on from `index`, wrapping at the ends.
*/
export function getNextAlignmentIndex({
  index,
  key,
  count,
}: {
  index: number;
  key: string;
  count: number;
}): number | null {
  if (key === "ArrowRight" || key === "ArrowDown") {
    return (index + 1) % count;
  }
  if (key === "ArrowLeft" || key === "ArrowUp") {
    return (index - 1 + count) % count;
  }
  if (key === "Home") {
    return 0;
  }
  if (key === "End") {
    return count - 1;
  }
  return null;
}

/*
  ONE alignment button showing the current alignment's icon (owner review,
  8 Dec 2026: three buttons made the toolbar too wide). It opens a small
  segmented control centred beneath it. Arrow keys move within it, Enter or
  Space picks, Escape returns to the button. Picking the active alignment
  again clears it back to the block's own alignment.
*/
export function AlignmentControls() {
  const { editor } = useBubbleMenuContext();
  const activeAlign = useEditorState({
    editor,
    selector: ({ editor: editorState }): TextAlign | null => {
      for (const { align } of ALIGNMENT_OPTIONS) {
        if (editorState?.isActive({ textAlign: align }) === true) {
          return align;
        }
      }
      return null;
    },
  });
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const shownOption =
    ALIGNMENT_OPTIONS.find((option) => option.align === activeAlign) ?? ALIGNMENT_OPTIONS[0]!;
  const activeIndex = Math.max(
    0,
    ALIGNMENT_OPTIONS.findIndex((option) => option.align === shownOption.align),
  );

  /*
    Focus the current option when the control opens (a stable callback, so
    it runs on mount only, not on every editor update).
  */
  const focusActiveOption = useCallback(
    (element: HTMLDivElement | null) => {
      if (element !== null) {
        queueMicrotask(() => optionRefs.current[activeIndex]?.focus());
      }
    },
    [activeIndex],
  );

  return (
    <SpanControlShell
      name="Alignment"
      label={`Alignment: ${activeAlign === null ? "Default" : shownOption.label}`}
      isActive={activeAlign !== null}
      trigger={shownOption.icon}
      popoverClassName="flock-align-popover"
    >
      {(close) => (
        <div
          role="radiogroup"
          aria-label="Alignment"
          className="flock-align-segments"
          ref={focusActiveOption}
          onKeyDown={(event) => {
            const index = optionRefs.current.findIndex((element) => element === document.activeElement);
            const next = getNextAlignmentIndex({
              index: index < 0 ? activeIndex : index,
              key: event.key,
              count: ALIGNMENT_OPTIONS.length,
            });
            if (next !== null) {
              event.preventDefault();
              optionRefs.current[next]?.focus();
            }
          }}
        >
          {ALIGNMENT_OPTIONS.map(({ align, label, icon }, index) => (
            <button
              key={align}
              ref={(element) => {
                optionRefs.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={activeAlign === align}
              aria-label={label}
              tabIndex={index === activeIndex ? 0 : -1}
              className="flock-align-segment"
              data-active={activeAlign === align || undefined}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                if (editor !== null) {
                  toggleNodeTextAlign(editor, align);
                }
                close();
              }}
            >
              {icon}
            </button>
          ))}
        </div>
      )}
    </SpanControlShell>
  );
}
