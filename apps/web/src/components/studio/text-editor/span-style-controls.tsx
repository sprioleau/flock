"use client";

import {
  BubbleMenuItem,
  CheckIcon,
  ChevronDownIcon,
  useBubbleMenuContext,
} from "@react-email/editor/ui";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { EllipsisIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EMAIL_SAFE_FONT_OPTIONS } from "./email-safe-fonts";
import { ColorSwatchSections } from "../property-panel/ColorSwatchSections";

/*
  Span-level typography controls for the inline-editor bubble menu: font
  family, font size, text color, and highlight. The Resend BubbleMenu ships
  no TextStyle-family selectors, so these compose its primitives
  (BubbleMenuItem + the --re-* theme variables via classes in
  inline-text-editor.css) around the official Tiptap extension commands
  (setFontFamily / setFontSize / setColor / setHighlight).

  INVARIANT (session-close logic): every popover renders in place — NO
  portal — so it stays inside the editor wrapper and an open dropdown never
  trips InlineTextEditor's outside-pointerdown commit.
*/

/*
  Font sizes offered for spans, in px. The block defaults (14px paragraphs,
  32/24/20px headings) come from the renderer; a span mark overrides them.
*/
const FONT_SIZE_OPTIONS = ["12px", "14px", "16px", "18px", "20px", "24px", "28px", "32px"] as const;

/*
  Email-safe text colors (hex only — every client supports inline hex).
*/
const TEXT_COLOR_OPTIONS = [
  "#1a1a2e",
  "#6b7280",
  "#b91c1c",
  "#c2410c",
  "#a16207",
  "#15803d",
  "#1d4ed8",
  "#7e22ce",
  "#be185d",
  "#ffffff",
] as const;

/*
  Soft background colors that keep dark text readable.
*/
const HIGHLIGHT_COLOR_OPTIONS = [
  "#fff3a3",
  "#fecaca",
  "#fed7aa",
  "#bbf7d0",
  "#bfdbfe",
  "#e9d5ff",
  "#fbcfe8",
  "#e5e7eb",
] as const;

interface SpanControlShellProps {
  name: string;
  /*
    Accessible name when it should differ from `name` (which also keys
    the item for the menu's styles).
  */
  label?: string;
  isActive: boolean;
  trigger: ReactNode;
  /*
    Extra class for the popover, e.g. to centre it under the trigger.
  */
  popoverClassName?: string;
  /*
    Popover content; call `close` after applying a selection.
  */
  children: (close: () => void) => ReactNode;
}

/*
  Trigger button (BubbleMenuItem, matching the B/I/U/S look) + in-place
  popover. The popover closes on pointerdown outside the control and on
  Escape (capture-phase, stopping propagation so an open popover swallows
  the Escape instead of the editor committing the session).
*/
export function SpanControlShell({
  name,
  label,
  isActive,
  trigger,
  popoverClassName,
  children,
}: SpanControlShellProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const container = containerRef.current;
      if (container !== null && event.target instanceof Node && !container.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setIsOpen(false);
        /*
          Back to the button the popover came from, so the keyboard user
          is never stranded.
        */
        if (containerRef.current?.contains(document.activeElement) === true) {
          triggerRef.current?.focus();
        }
      }
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className="flock-span-control">
      <BubbleMenuItem
        ref={triggerRef}
        name={name}
        aria-label={label ?? name}
        aria-expanded={isOpen}
        isActive={isActive || isOpen}
        onCommand={() => setIsOpen((wasOpen) => !wasOpen)}
        /*
          Keep the editor's selection: never let the trigger steal focus.
        */
        onPointerDown={(event) => event.preventDefault()}
      >
        {trigger}
      </BubbleMenuItem>
      {isOpen && (
        <div className={popoverClassName === undefined ? "flock-span-popover" : `flock-span-popover ${popoverClassName}`}>
          {children(() => setIsOpen(false))}
        </div>
      )}
    </div>
  );
}

interface OptionRowProps {
  isActive: boolean;
  onSelect: () => void;
  style?: React.CSSProperties;
  children: ReactNode;
}

export function OptionRow({ isActive, onSelect, style, children }: OptionRowProps) {
  return (
    <button
      type="button"
      className="flock-span-option"
      data-active={isActive || undefined}
      onPointerDown={(event) => event.preventDefault()}
      onClick={onSelect}
    >
      <span className="flock-span-option-label" style={style}>
        {children}
      </span>
      {isActive && <CheckIcon width={14} height={14} />}
    </button>
  );
}

interface SwatchGridProps {
  colors: readonly string[];
  activeColor: string | undefined;
  onSelect: (color: string) => void;
}

function SwatchGrid({ colors, activeColor, onSelect }: SwatchGridProps) {
  return (
    <div className="flock-swatch-grid">
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          className="flock-swatch"
          data-active={color === activeColor || undefined}
          style={{ backgroundColor: color }}
          aria-label={color}
          title={color}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onSelect(color)}
        />
      ))}
    </div>
  );
}

/*
  Reactive read of the selection's textStyle/highlight attrs.
*/
function useSpanStyleState(editor: Editor) {
  return useEditorState({
    editor,
    selector: ({ editor: instance }) => {
      const textStyle = instance.getAttributes("textStyle");
      const highlight = instance.getAttributes("highlight");
      return {
        fontFamily: typeof textStyle.fontFamily === "string" ? textStyle.fontFamily : undefined,
        fontSize: typeof textStyle.fontSize === "string" ? textStyle.fontSize : undefined,
        color: typeof textStyle.color === "string" ? textStyle.color : undefined,
        highlightColor: typeof highlight.color === "string" ? highlight.color : undefined,
      };
    },
  });
}

/*
  Font family and size in ONE compact control ("Inter · 12"), to keep the
  toolbar narrow. Its popover lists the fonts, then the sizes as chips.
*/
export function FontControl() {
  const { editor } = useBubbleMenuContext();
  const { fontFamily, fontSize } = useSpanStyleState(editor);
  const activeOption = EMAIL_SAFE_FONT_OPTIONS.find((option) => option.value === fontFamily);
  /*
    "Aa" stands in for the block's own font, so an untouched selection
    reads "Aa · 12" rather than spelling out a placeholder.
  */
  const familyLabel = activeOption?.label.split(",")[0]?.split(" ")[0] ?? "Aa";
  const sizeLabel = fontSize?.replace("px", "");
  const triggerText = sizeLabel === undefined ? familyLabel : `${familyLabel} · ${sizeLabel}`;

  const selectFont = (value: string | undefined) => {
    if (value === undefined) {
      editor.chain().focus().unsetFontFamily().run();
    } else {
      editor.chain().focus().setFontFamily(value).run();
    }
  };
  const selectSize = (value: string | undefined) => {
    if (value === undefined) {
      editor.chain().focus().unsetFontSize().run();
    } else {
      editor.chain().focus().setFontSize(value).run();
    }
  };

  return (
    <SpanControlShell
      name="Font"
      label={`Font and size: ${activeOption?.label ?? "default font"}, ${
        sizeLabel === undefined ? "default size" : `${sizeLabel} px`
      }`}
      isActive={fontFamily !== undefined || fontSize !== undefined}
      trigger={
        <span className="flock-span-trigger-label">
          <span style={activeOption !== undefined ? { fontFamily: activeOption.value } : undefined}>
            {triggerText}
          </span>
          <ChevronDownIcon width={12} height={12} />
        </span>
      }
    >
      {(close) => (
        <>
          <p className="flock-span-section-label">Font</p>
          <OptionRow
            isActive={fontFamily === undefined}
            onSelect={() => {
              selectFont(undefined);
              close();
            }}
          >
            Default
          </OptionRow>
          {EMAIL_SAFE_FONT_OPTIONS.map((option) => (
            <OptionRow
              key={option.value}
              isActive={option.value === fontFamily}
              onSelect={() => {
                selectFont(option.value);
                close();
              }}
              style={{ fontFamily: option.value }}
            >
              {option.label}
            </OptionRow>
          ))}
          <p className="flock-span-section-label">Size</p>
          <div className="flock-size-chips">
            <button
              type="button"
              className="flock-size-chip"
              data-active={fontSize === undefined || undefined}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                selectSize(undefined);
                close();
              }}
            >
              Auto
            </button>
            {FONT_SIZE_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                className="flock-size-chip"
                data-active={option === fontSize || undefined}
                aria-label={`${option.replace("px", "")} px`}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  selectSize(option);
                  close();
                }}
              >
                {option.replace("px", "")}
              </button>
            ))}
          </div>
        </>
      )}
    </SpanControlShell>
  );
}

type ColorTab = "text" | "highlight";

/*
  Text color and highlight in ONE button. The "A" carries the text color as
  its underline and sits on the highlight color. Its popover has Text and
  Highlight tabs over the same swatch grid.
*/
export function ColorControl() {
  const { editor } = useBubbleMenuContext();
  const { color, highlightColor } = useSpanStyleState(editor);
  const [tab, setTab] = useState<ColorTab>("text");

  const applyColor = (value: string | undefined) => {
    if (tab === "text") {
      if (value === undefined) {
        editor.chain().focus().unsetColor().run();
      } else {
        editor.chain().focus().setColor(value).run();
      }
      return;
    }
    if (value === undefined) {
      editor.chain().focus().unsetHighlight().run();
    } else {
      editor.chain().focus().setHighlight({ color: value }).run();
    }
  };

  return (
    <SpanControlShell
      name="Color"
      label="Color and highlight"
      popoverClassName="flock-color-popover"
      isActive={color !== undefined || highlightColor !== undefined}
      trigger={
        <span className="flock-span-trigger-label">
          <span
            className="flock-color-a"
            style={{
              borderBottomColor: color ?? "currentColor",
              backgroundColor: highlightColor,
            }}
          >
            A
          </span>
        </span>
      }
    >
      {(close) => (
        <>
          <div role="tablist" aria-label="Color type" className="flock-color-tabs">
            {(["text", "highlight"] as const).map((candidate) => (
              <button
                key={candidate}
                type="button"
                role="tab"
                aria-selected={tab === candidate}
                className="flock-color-tab"
                data-active={tab === candidate || undefined}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => setTab(candidate)}
              >
                {candidate === "text" ? "Text" : "Highlight"}
              </button>
            ))}
          </div>
          <div role="tabpanel" aria-label={tab === "text" ? "Text color" : "Highlight color"}>
            {/*
              Text color offers the same rows as every other color control
              (colors in this email, then the brand's core colors), then a
              few basics. Highlights keep their soft tints: a brand's deep
              green behind text would bury it.
            */}
            {tab === "text" && (
              <div className="flock-color-sections">
                <ColorSwatchSections
                  currentColor={color ?? null}
                  keepsEditorFocus
                  onPick={(value) => {
                    if (value !== null) {
                      applyColor(value);
                      close();
                    }
                  }}
                />
                <p className="flock-span-section-label">Basics</p>
              </div>
            )}
            <SwatchGrid
              colors={tab === "text" ? TEXT_COLOR_OPTIONS : HIGHLIGHT_COLOR_OPTIONS}
              activeColor={tab === "text" ? color : highlightColor}
              onSelect={(value) => {
                applyColor(value);
                close();
              }}
            />
            <OptionRow
              isActive={(tab === "text" ? color : highlightColor) === undefined}
              onSelect={() => {
                applyColor(undefined);
                close();
              }}
            >
              {tab === "text" ? "Default" : "None"}
            </OptionRow>
          </div>
        </>
      )}
    </SpanControlShell>
  );
}

/*
  Underline and strikethrough, tucked behind one overflow button: Bold and
  Italic stay on the toolbar, the rarer marks live here.
*/
export function MoreTextStylesControl() {
  const { editor } = useBubbleMenuContext();
  const marks = useEditorState({
    editor,
    selector: ({ editor: instance }) => ({
      isUnderline: instance.isActive("underline"),
      isStrike: instance.isActive("strike"),
    }),
  });

  return (
    <SpanControlShell
      name="More text styles"
      isActive={marks.isUnderline || marks.isStrike}
      trigger={<EllipsisIcon width={14} height={14} />}
    >
      {(close) => (
        <>
          <OptionRow
            isActive={marks.isUnderline}
            onSelect={() => {
              editor.chain().focus().toggleUnderline().run();
              close();
            }}
            style={{ textDecoration: "underline" }}
          >
            Underline
          </OptionRow>
          <OptionRow
            isActive={marks.isStrike}
            onSelect={() => {
              editor.chain().focus().toggleStrike().run();
              close();
            }}
            style={{ textDecoration: "line-through" }}
          >
            Strikethrough
          </OptionRow>
        </>
      )}
    </SpanControlShell>
  );
}
