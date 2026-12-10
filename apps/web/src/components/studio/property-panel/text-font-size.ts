import {
  HEADING_FONT_SIZES,
  PARAGRAPH_FONT_SIZE_PX,
  type InlineNode,
  type TextDoc,
  type TextMark,
} from "@flock/email-sdk";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

/*
  FONT SIZE for the text panel's Typography group.

  Where the size lives: a textStyle `fontSize` mark on the text runs, NOT a
  block property. That is the SDK's one model for type size: the inline
  toolbar's size chips set it, section templates and "Fit heading" write it,
  and the renderer, the phone step-down for display sizes and the fill-row
  estimate all read it. A block-level size would be a second, competing
  source, would flatten a block's heading and paragraphs to one size, and
  would need a schema change. The field therefore writes the mark:
  - on the selected text while the block's inline editor is open with a
    selection (exactly what the toolbar does), or
  - on every run in the block otherwise (one updateText, one undo step).

  What it shows: the size a run actually renders at is its mark, else its
  node's default (headings 32/24/20, paragraphs 14). A uniform size reads as
  that number; mixed sizes read "Mixed". The value is "set" only when every
  run carries the same mark; otherwise the field is empty and its
  placeholder shows the effective size, like the padding fields.
*/

export const FONT_SIZE_RANGE = { min: 8, max: 96 } as const;

export interface FontSizeRun {
  /*
    The run's fontSize mark in px, undefined when it has none.
  */
  markSize: number | undefined;
  /*
    The size its node gives it without a mark.
  */
  defaultSize: number;
}

export interface FontSizeSummary {
  /*
    The common mark size when every run carries the same one.
  */
  value: number | undefined;
  /*
    The common rendered size, or undefined when runs differ ("Mixed").
  */
  effective: number | undefined;
  /*
    The largest rendered size (where stepping a mixed selection starts).
  */
  largest: number | undefined;
}

export function parsePixelSize(fontSize: unknown): number | undefined {
  if (typeof fontSize !== "string") {
    return undefined;
  }
  const match = /^(\d+(?:\.\d+)?)px$/.exec(fontSize);
  return match === null ? undefined : Number(match[1]);
}

export function nodeDefaultFontSize(node: { type: string; level?: unknown }): number {
  if (node.type === "heading" && (node.level === 1 || node.level === 2 || node.level === 3)) {
    return Number.parseInt(HEADING_FONT_SIZES[node.level], 10);
  }
  return PARAGRAPH_FONT_SIZE_PX;
}

export function summarizeFontSize(runs: readonly FontSizeRun[]): FontSizeSummary {
  if (runs.length === 0) {
    return { value: undefined, effective: undefined, largest: undefined };
  }
  const effectiveSizes = new Set(runs.map((run) => run.markSize ?? run.defaultSize));
  const markSizes = new Set(runs.map((run) => run.markSize));
  const [onlyEffective] = effectiveSizes;
  const [onlyMark] = markSizes;
  return {
    value: markSizes.size === 1 ? onlyMark : undefined,
    effective: effectiveSizes.size === 1 ? onlyEffective : undefined,
    largest: Math.max(...effectiveSizes),
  };
}

function runMarkSize(inline: InlineNode): number | undefined {
  if (inline.type !== "text") {
    return undefined;
  }
  const textStyle = inline.marks?.find((mark) => mark.type === "textStyle");
  return textStyle?.type === "textStyle" ? parsePixelSize(textStyle.attrs.fontSize) : undefined;
}

/*
  Every text run in the block. A node with no text still counts once at its
  default size, so an empty paragraph reads 14 rather than nothing.
*/
export function textDocFontSizeRuns(text: TextDoc): FontSizeRun[] {
  return text.content.flatMap((node) => {
    const defaultSize = nodeDefaultFontSize({
      type: node.type,
      level: node.type === "heading" ? node.attrs.level : undefined,
    });
    const textRuns = (node.content ?? []).filter((inline) => inline.type === "text");
    if (textRuns.length === 0) {
      return [{ markSize: undefined, defaultSize }];
    }
    return textRuns.map((inline) => ({ markSize: runMarkSize(inline), defaultSize }));
  });
}

/*
  The runs of a live editor doc between two positions (the selection).
*/
export function proseMirrorFontSizeRuns(
  doc: ProseMirrorNode,
  { from, to }: { from: number; to: number },
): FontSizeRun[] {
  const runs: FontSizeRun[] = [];
  doc.nodesBetween(from, to, (node, position) => {
    if (!node.isText) {
      return true;
    }
    const parent = doc.resolve(position).parent;
    const textStyle = node.marks.find((mark) => mark.type.name === "textStyle");
    runs.push({
      markSize: parsePixelSize(textStyle?.attrs.fontSize),
      defaultSize: nodeDefaultFontSize({ type: parent.type.name, level: parent.attrs.level }),
    });
    return false;
  });
  return runs;
}

function withFontSize(marks: TextMark[] | undefined, fontSize: number | undefined): TextMark[] | undefined {
  const existing = marks ?? [];
  const next: TextMark[] = [];
  let hasTextStyle = false;
  for (const mark of existing) {
    if (mark.type !== "textStyle") {
      next.push(mark);
      continue;
    }
    hasTextStyle = true;
    const attrs = { ...mark.attrs, fontSize: fontSize === undefined ? undefined : `${fontSize}px` };
    if (attrs.fontSize === undefined) {
      delete attrs.fontSize;
    }
    /*
      The SDK rejects an empty textStyle mark: drop it when the size was
      its only attribute.
    */
    if (Object.values(attrs).some((value) => value !== undefined)) {
      next.push({ ...mark, attrs });
    }
  }
  if (!hasTextStyle && fontSize !== undefined) {
    next.push({ type: "textStyle", attrs: { fontSize: `${fontSize}px` } });
  }
  return next.length === 0 ? undefined : next;
}

/*
  The block's doc with every run at `fontSize` (undefined removes the size,
  so each run falls back to its node's default).
*/
export function applyFontSizeToTextDoc(text: TextDoc, fontSize: number | undefined): TextDoc {
  return {
    ...text,
    content: text.content.map((node) => ({
      ...node,
      ...(node.content === undefined
        ? {}
        : {
            content: node.content.map((inline) => {
              if (inline.type !== "text") {
                return inline;
              }
              const marks = withFontSize(inline.marks, fontSize);
              const next = { ...inline, marks };
              if (marks === undefined) {
                delete next.marks;
              }
              return next;
            }),
          }),
    })),
  };
}
