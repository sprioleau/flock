import { isVisibleColor, parseCssColor } from "./color-names";
import type { CanvasTarget } from "./pointer-trail";
import type { CanvasSnapshot, ReferenceTarget, SnapshotSection } from "./resolve-reference";
import type { ReferenceBlockKind } from "./scan-references";

/*
  Reads the studio canvas from the DOM for spoken references: what is under
  a point, which drafts are in view and in what order, and what each section
  looks like.

  It works on geometry, not on elementFromPoint, because the sibling drafts
  are read-only previews with pointer-events turned off. Both kinds of frame
  mark their blocks: the editable draft with `data-block-id` and
  `data-block-type` (BlockShell), the previews with the SDK's
  `data-flock-block-id` and `data-flock-block-type` (ReadOnlyEmailPreview).
*/

const FRAME_SELECTOR = '[data-testid="draft-frame"]';
const BLOCK_SELECTOR = "[data-block-id], [data-flock-block-id]";

function readBlockId(element: Element): string | undefined {
  return element.getAttribute("data-block-id") ?? element.getAttribute("data-flock-block-id") ?? undefined;
}

function readBlockType(element: Element): string | undefined {
  return element.getAttribute("data-block-type") ?? element.getAttribute("data-flock-block-type") ?? undefined;
}

function contains(rect: DOMRect, point: { x: number; y: number }): boolean {
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

function listFrames(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FRAME_SELECTOR)];
}

/*
  The blocks of one frame, outermost first (document order).
*/
function listBlocks(frame: HTMLElement): HTMLElement[] {
  return [...frame.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)].filter(
    (element) => readBlockId(element) !== "root",
  );
}

export interface CanvasFrame {
  documentId: string;
  draftName: string;
  element: HTMLElement;
  blocks: { id: string; type: string; element: HTMLElement }[];
}

/*
  Every draft on the canvas with its blocks, for picking by area.
*/
export function readCanvasFrames(): CanvasFrame[] {
  return listFrames().flatMap((element) => {
    const documentId = element.getAttribute("data-document-id");
    if (documentId === null) {
      return [];
    }
    const blocks = listBlocks(element).map((block) => ({ id: readBlockId(block) ?? "", type: readBlockType(block) ?? "", element: block }));
    return [{ documentId, draftName: readFrameName(element), element, blocks }];
  });
}

export function readFrameName(frame: HTMLElement): string {
  return frame.getAttribute("data-draft-name") ?? "Draft";
}

export function hitTestCanvas(point: { x: number; y: number }): CanvasTarget | null {
  const frame = listFrames().find((candidate) => contains(candidate.getBoundingClientRect(), point));
  const documentId = frame?.getAttribute("data-document-id");
  if (frame === undefined || documentId === null || documentId === undefined) {
    return null;
  }
  let sectionId: string | undefined;
  let innermost: { element: HTMLElement; area: number } | null = null;
  for (const block of listBlocks(frame)) {
    const rect = block.getBoundingClientRect();
    if (rect.width === 0 || !contains(rect, point)) {
      continue;
    }
    if (readBlockType(block) === "section" && sectionId === undefined) {
      sectionId = readBlockId(block);
    }
    const area = rect.width * rect.height;
    if (innermost === null || area <= innermost.area) {
      innermost = { element: block, area };
    }
  }
  if (innermost === null) {
    return { documentId };
  }
  return {
    documentId,
    sectionId,
    blockId: readBlockId(innermost.element),
    blockType: readBlockType(innermost.element),
  };
}

/*
  The element a reference points at: the block, or the whole frame.
*/
export function findTargetElement(target: ReferenceTarget): HTMLElement | null {
  const frame = listFrames().find((candidate) => candidate.getAttribute("data-document-id") === target.documentId);
  if (frame === undefined) {
    return null;
  }
  if (target.blockId === undefined) {
    return frame;
  }
  const escaped = CSS.escape(target.blockId);
  return frame.querySelector<HTMLElement>(`[data-block-id="${escaped}"], [data-flock-block-id="${escaped}"]`);
}

/*
  The part of the screen that shows the canvas: the frames scroller, which
  stops at the chat panel, falling back to the window.
*/
export function readCanvasViewport(): { left: number; top: number; right: number; bottom: number } {
  const scroller = document.querySelector<HTMLElement>("[data-frames-scroller]");
  if (scroller === null) {
    return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  }
  const rect = scroller.getBoundingClientRect();
  return {
    left: Math.max(rect.left, 0),
    top: Math.max(rect.top, 0),
    right: Math.min(rect.right, window.innerWidth),
    bottom: Math.min(rect.bottom, window.innerHeight),
  };
}

/* A draft counts as in view once a real slice of it shows, not a sliver at the edge. */
const MIN_VISIBLE_PX = 48;

function isInViewport({ rect, viewport }: { rect: DOMRect; viewport: ReturnType<typeof readCanvasViewport> }): boolean {
  const visibleWidth = Math.min(rect.right, viewport.right) - Math.max(rect.left, viewport.left);
  const visibleHeight = Math.min(rect.bottom, viewport.bottom) - Math.max(rect.top, viewport.top);
  if (rect.width <= 0 || visibleWidth <= 0 || visibleHeight <= 0) {
    return false;
  }
  return visibleWidth >= Math.min(MIN_VISIBLE_PX, rect.width);
}

/*
  The first visible fill inside an element, searching shallow descendants:
  a section's own element is often transparent while its inner container
  carries the colour.
*/
function readFill(element: HTMLElement): string | null {
  const queue: HTMLElement[] = [element];
  let visited = 0;
  while (queue.length > 0 && visited < 12) {
    const current = queue.shift() as HTMLElement;
    visited += 1;
    const color = getComputedStyle(current).backgroundColor;
    if (isVisibleColor(color)) {
      return color;
    }
    for (const child of current.children) {
      if (child instanceof HTMLElement && readBlockId(child) === undefined) {
        queue.push(child);
      }
    }
  }
  return null;
}

/*
  The average colour of a loaded image, or null when the browser will not
  let the page read its pixels (a cross-origin image without CORS).
*/
const imageColorCache = new Map<string, string | null>();

function averageImageColor(image: HTMLImageElement): string | null {
  const source = image.currentSrc || image.src;
  if (source.length === 0 || !image.complete || image.naturalWidth === 0) {
    return null;
  }
  const cached = imageColorCache.get(source);
  if (cached !== undefined) {
    return cached;
  }
  let color: string | null = null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context !== null) {
      context.drawImage(image, 0, 0, 8, 8);
      const { data } = context.getImageData(0, 0, 8, 8);
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let index = 0; index < data.length; index += 4) {
        red += data[index];
        green += data[index + 1];
        blue += data[index + 2];
      }
      const count = data.length / 4;
      color = `rgb(${Math.round(red / count)}, ${Math.round(green / count)}, ${Math.round(blue / count)})`;
    }
  } catch {
    /*
      The canvas image has no CORS grant, so its pixels are locked. Load a
      separate copy that asks for one; the next snapshot (a few hundred
      milliseconds later while dictating) reads the cached result.
    */
    requestCorsImageColor(source);
    return null;
  }
  imageColorCache.set(source, color);
  return color;
}

const pendingImageColors = new Set<string>();

function requestCorsImageColor(source: string): void {
  if (pendingImageColors.has(source) || imageColorCache.has(source)) {
    return;
  }
  pendingImageColors.add(source);
  const copy = new Image();
  copy.crossOrigin = "anonymous";
  copy.onload = () => {
    pendingImageColors.delete(source);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 8;
      canvas.height = 8;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context === null) {
        imageColorCache.set(source, null);
        return;
      }
      context.drawImage(copy, 0, 0, 8, 8);
      const { data } = context.getImageData(0, 0, 8, 8);
      let red = 0;
      let green = 0;
      let blue = 0;
      for (let index = 0; index < data.length; index += 4) {
        red += data[index];
        green += data[index + 1];
        blue += data[index + 2];
      }
      const count = data.length / 4;
      imageColorCache.set(
        source,
        `rgb(${Math.round(red / count)}, ${Math.round(green / count)}, ${Math.round(blue / count)})`,
      );
    } catch {
      imageColorCache.set(source, null);
    }
  };
  copy.onerror = () => {
    pendingImageColors.delete(source);
    imageColorCache.set(source, null);
  };
  copy.src = source;
}

/*
  Starts reading the colours of every image in view, so a "the green one"
  said a moment later can match a photo. Called when dictation starts.
*/
export function warmImageColors(): void {
  for (const image of document.querySelectorAll<HTMLImageElement>(`${FRAME_SELECTOR} img`)) {
    averageImageColor(image);
  }
}

/*
  Each fill inside a section with the share of the section's area it
  covers. Nested fills are counted at their own size, which is close enough
  for "which colour is this section".
*/
function readFillShares(section: HTMLElement): { color: string; share: number }[] {
  const sectionRect = section.getBoundingClientRect();
  const sectionArea = sectionRect.width * sectionRect.height;
  if (sectionArea === 0) {
    return [];
  }
  const areas = new Map<string, number>();
  const add = ({ color, element }: { color: string; element: Element }): void => {
    const rect = element.getBoundingClientRect();
    areas.set(color, (areas.get(color) ?? 0) + rect.width * rect.height);
  };
  const elements = [section, ...section.querySelectorAll("*")].slice(0, 600);
  for (const element of elements) {
    if (element instanceof HTMLImageElement) {
      const color = averageImageColor(element);
      if (color !== null) {
        add({ color, element });
      }
      continue;
    }
    const color = getComputedStyle(element).backgroundColor;
    if (isVisibleColor(color)) {
      add({ color, element });
    }
  }
  return [...areas.entries()]
    .map(([color, area]) => ({ color, share: Math.min(1, area / sectionArea) }))
    .sort((a, b) => b.share - a.share)
    .slice(0, 6);
}

/*
  A section's most visible colour that is not near-white (its photo or band
  often says more than its background), for the pill swatch.
*/
function dominantFill(section: HTMLElement): string | null {
  const colourful = readFillShares(section).find((fill) => {
    const parsed = parseCssColor(fill.color);
    return fill.share >= 0.2 && parsed !== null && parsed.lightness < 0.94;
  });
  return colourful?.color ?? readFill(section);
}

function blockKindOf({ element, type }: { element: HTMLElement; type: string | undefined }): ReferenceBlockKind | null {
  if (type === "image") {
    return "image";
  }
  if (type === "button") {
    return "button";
  }
  if (type === "text") {
    return element.querySelector("h1, h2, h3, h4") !== null ? "heading" : "text";
  }
  return null;
}

function readSection({ section, documentId }: { section: HTMLElement; documentId: string }): SnapshotSection {
  const blockIdsByKind: SnapshotSection["blockIdsByKind"] = {};
  let headingColor: string | null = null;
  let buttonColor: string | null = null;
  for (const block of section.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)) {
    const kind = blockKindOf({ element: block, type: readBlockType(block) });
    const blockId = readBlockId(block);
    if (kind === null || blockId === undefined) {
      continue;
    }
    if (blockIdsByKind[kind] === undefined) {
      blockIdsByKind[kind] = blockId;
    }
    if (kind === "heading" && headingColor === null) {
      const heading = block.querySelector<HTMLElement>("h1, h2, h3, h4") ?? block;
      headingColor = getComputedStyle(heading).color;
    }
    if (kind === "button" && buttonColor === null) {
      const anchor = block.querySelector<HTMLElement>("a") ?? block;
      buttonColor = readFill(anchor);
    }
  }
  /*
    Without a heading block, the first text block's colour stands in.
  */
  if (headingColor === null && blockIdsByKind.text !== undefined) {
    const text = section.querySelector<HTMLElement>(
      `[data-block-id="${CSS.escape(blockIdsByKind.text)}"], [data-flock-block-id="${CSS.escape(blockIdsByKind.text)}"]`,
    );
    headingColor = text === null ? null : getComputedStyle(text.querySelector("p, span") ?? text).color;
  }
  return {
    documentId,
    sectionId: readBlockId(section) as string,
    background: readFill(section),
    fills: readFillShares(section),
    headingColor,
    buttonColor,
    blockIdsByKind,
  };
}

/*
  The drafts in view in reading order (rows top to bottom, then left to
  right), and every section of those drafts.
*/
function listFramesInReadingOrder(): { frame: HTMLElement; rect: DOMRect }[] {
  return listFrames()
    .map((frame) => ({ frame, rect: frame.getBoundingClientRect() }))
    .sort((a, b) => (Math.abs(a.rect.top - b.rect.top) > 80 ? a.rect.top - b.rect.top : a.rect.left - b.rect.left));
}

/*
  "Email 2": people call drafts emails and count them in reading order, so
  the pill says which one in the same words. A lone draft is just "Email".
*/
function readEmailLabel(frame: HTMLElement): string {
  const ordered = listFramesInReadingOrder();
  const position = ordered.findIndex((item) => item.frame === frame);
  return ordered.length < 2 || position === -1 ? "Email" : `Email ${position + 1}`;
}

export function readCanvasSnapshot(): CanvasSnapshot {
  const ordered = listFramesInReadingOrder();
  const viewport = readCanvasViewport();
  const visible = ordered.filter(({ rect }) => isInViewport({ rect, viewport }));
  const sections: SnapshotSection[] = [];
  for (const { frame } of visible) {
    const documentId = frame.getAttribute("data-document-id");
    if (documentId === null) {
      continue;
    }
    for (const block of listBlocks(frame)) {
      if (readBlockType(block) === "section") {
        sections.push(readSection({ section: block, documentId }));
      }
    }
  }
  const toSnapshotFrame = ({ frame }: { frame: HTMLElement }) => ({
    documentId: frame.getAttribute("data-document-id") ?? "",
    name: readFrameName(frame),
  });
  return {
    frames: visible.map(toSnapshotFrame),
    allFrames: ordered.map(toSnapshotFrame),
    sections,
  };
}

export interface TargetDescription {
  /*
    The pill's word: "Email 2", "Section", "Image", "Button", "Heading", "Text".
  */
  label: string;
  kind: "draft" | "section" | "image" | "button" | "heading" | "text" | "block";
  /*
    The full name for the hover card.
  */
  title: string;
  draftName: string;
  swatch: string | null;
}

function textSnippet(element: HTMLElement): string {
  const text = (element.innerText || element.textContent || "").replace(/\s+/g, " ").trim();
  return text.length > 56 ? `${text.slice(0, 55).trimEnd()}…` : text;
}

export function describeTarget(target: ReferenceTarget): TargetDescription | null {
  const element = findTargetElement(target);
  if (element === null) {
    return null;
  }
  const frame = element.closest<HTMLElement>(FRAME_SELECTOR) ?? element;
  const draftName = readFrameName(frame);
  if (target.blockId === undefined) {
    const firstSection = listBlocks(frame).find((block) => readBlockType(block) === "section");
    return {
      label: readEmailLabel(frame),
      kind: "draft",
      title: draftName,
      draftName,
      swatch: firstSection === undefined ? null : readFill(firstSection),
    };
  }
  const type = readBlockType(element);
  const kind = type === "section" ? "section" : (blockKindOf({ element, type }) ?? "block");
  const heading = element.querySelector<HTMLElement>("h1, h2, h3, h4");
  const snippet = textSnippet(heading ?? element);
  const labels: Record<TargetDescription["kind"], string> = {
    draft: "Email",
    section: "Section",
    image: "Image",
    button: "Button",
    heading: "Heading",
    text: "Text",
    block: type === undefined ? "Block" : type.charAt(0).toUpperCase() + type.slice(1),
  };
  const image = kind === "image" ? element.querySelector("img") : null;
  return {
    label: labels[kind],
    kind,
    title:
      kind === "image"
        ? image?.getAttribute("alt") || "Image"
        : kind === "button"
          ? `“${snippet || "Button"}” button`
          : snippet.length > 0
            ? kind === "section"
              ? snippet
              : `“${snippet}”`
            : labels[kind],
    draftName,
    swatch:
      kind === "button"
        ? readFill(element.querySelector<HTMLElement>("a") ?? element)
        : kind === "section"
          ? dominantFill(element)
          : readFill(element),
  };
}
