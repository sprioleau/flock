import { intersect, pickBlocksInArea, type Rect } from "@/lib/pointing/blocks-in-area";
import type { PointedArea } from "@/lib/pointing/pointed-context";
import { describeTarget, readCanvasFrames } from "@/lib/voice-references/canvas-targets";

export interface ReadArea {
  area: PointedArea;
  /*
    The box cut to the draft it is on, in screen pixels.
  */
  onScreen: Rect;
  box: Rect;
}

/*
  What a box on the screen is about: the draft it covers most and the
  blocks inside. Null when it touches no draft.
*/
export function readArea(dragged: Rect): ReadArea | null {
  const frames = readCanvasFrames()
    .map((frame) => ({ ...frame, rect: frame.element.getBoundingClientRect() }))
    .sort((first, second) => intersect(second.rect, dragged) - intersect(first.rect, dragged));
  const frame = frames[0];
  if (frame === undefined || intersect(frame.rect, dragged) === 0) {
    return null;
  }
  const left = Math.max(dragged.left, frame.rect.left);
  const top = Math.max(dragged.top, frame.rect.top);
  const onScreen = {
    left,
    top,
    width: Math.min(dragged.left + dragged.width, frame.rect.right) - left,
    height: Math.min(dragged.top + dragged.height, frame.rect.bottom) - top,
  };
  const ids = pickBlocksInArea({ blocks: frame.blocks.map(({ id, type, element }) => ({ id, type, rect: element.getBoundingClientRect() })), area: onScreen });
  return {
    onScreen,
    box: {
      left: (onScreen.left - frame.rect.left) / frame.rect.width,
      top: (onScreen.top - frame.rect.top) / frame.rect.height,
      width: onScreen.width / frame.rect.width,
      height: onScreen.height / frame.rect.height,
    },
    area: {
      documentId: frame.documentId,
      draftName: frame.draftName.slice(0, 160),
      blocks: ids.slice(0, 24).map((id) => {
        const type = frame.blocks.find((block) => block.id === id)?.type;
        const description = describeTarget({ documentId: frame.documentId, blockId: id, level: type === "section" ? "section" : "block" });
        return { id, label: (description?.label ?? "Block").slice(0, 40), title: (description?.title ?? "").slice(0, 160) };
      }),
    },
  };
}

/*
  Where a picked box is on the screen now.
*/
export function placeBox({ documentId, box }: { documentId: string; box: Rect }): Rect | null {
  const frame = readCanvasFrames().find((candidate) => candidate.documentId === documentId);
  if (frame === undefined) {
    return null;
  }
  const rect = frame.element.getBoundingClientRect();
  return { left: rect.left + box.left * rect.width, top: rect.top + box.top * rect.height, width: box.width * rect.width, height: box.height * rect.height };
}

/*
  "Heading, Text and Button", or "Section" for a whole one.
*/
export function summarizeArea(area: PointedArea): string {
  const labels = area.blocks.map((block) => block.label);
  const counts = [...new Set(labels)].map((label) => {
    const count = labels.filter((other) => other === label).length;
    return count === 1 ? label : `${count} ${label.toLowerCase()}s`;
  });
  if (counts.length === 0) {
    return "Empty space";
  }
  return counts.length === 1 ? counts[0]! : `${counts.slice(0, -1).join(", ")} and ${counts.at(-1)!}`;
}
