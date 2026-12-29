import type { Rect } from "@/lib/pointing/blocks-in-area";
import type { RecordedMoment } from "@/lib/pointing/recording";
import { describeTarget, findTargetElement, hitTestCanvas, readCanvasFrames } from "@/lib/voice-references/canvas-targets";
import { liftRestingTarget } from "@/lib/voice-references/pointer-trail";
import { placeBox } from "./read-area";

/*
  What the pointer is on, as a moment of a recording.
*/
export function readMoment({ point, atMs, action }: { point: { x: number; y: number }; atMs: number; action: "click" | "point" }): RecordedMoment | null {
  /*
    Resting on a paragraph means its section, as it does while holding
    Space. A click marks the exact block.
  */
  const rawHit = hitTestCanvas(point);
  const hit = rawHit === null || action === "click" ? rawHit : liftRestingTarget(rawHit);
  const target = hit === null ? null : { ...hit, level: hit.blockId === undefined ? "draft" as const : hit.blockType === "section" ? "section" as const : "block" as const };
  const frame = target === null ? undefined : readCanvasFrames().find((candidate) => candidate.documentId === target.documentId);
  if (target === null || frame === undefined) {
    return null;
  }
  const whole = frame.element.getBoundingClientRect();
  const element = target.blockId === undefined ? null : findTargetElement(target);
  const rect = element?.getBoundingClientRect() ?? whole;
  const description = target.blockId === undefined ? null : describeTarget(target);
  return {
    step: {
      atMs: Math.max(0, Math.round(atMs)),
      action,
      documentId: target.documentId,
      draftName: frame.draftName.slice(0, 160),
      ...(target.blockId === undefined ? {} : { block: { id: target.blockId, label: (description?.label ?? "Block").slice(0, 40), title: (description?.title ?? "").slice(0, 160) } }),
    },
    box: { left: (rect.left - whole.left) / whole.width, top: (rect.top - whole.top) / whole.height, width: rect.width / whole.width, height: rect.height / whole.height },
    spot: { x: (point.x - whole.left) / whole.width, y: (point.y - whole.top) / whole.height },
  };
}

/*
  The part of the draft to draw for a moment: the block with some of what
  is around it, the full width of the email. A block taller than the limit
  is cut around the pointer.
*/
const AROUND_SHARE_OF_WIDTH = 0.12;
const MAX_HEIGHT_SHARE_OF_WIDTH = 1.2;

export function placeMoment(moment: RecordedMoment): { area: Rect; spot: { x: number; y: number } } | null {
  const whole = placeBox({ documentId: moment.step.documentId, box: { left: 0, top: 0, width: 1, height: 1 } });
  if (whole === null) {
    return null;
  }
  const spot = { x: whole.left + moment.spot.x * whole.width, y: whole.top + moment.spot.y * whole.height };
  const around = AROUND_SHARE_OF_WIDTH * whole.width;
  const limit = MAX_HEIGHT_SHARE_OF_WIDTH * whole.width;
  const blockTop = whole.top + moment.box.top * whole.height - around;
  const blockBottom = whole.top + (moment.box.top + moment.box.height) * whole.height + around;
  const isTooTall = blockBottom - blockTop > limit;
  const top = Math.max(whole.top, isTooTall ? spot.y - limit / 2 : blockTop);
  const bottom = Math.min(whole.top + whole.height, isTooTall ? spot.y + limit / 2 : blockBottom);
  return { area: { left: whole.left, top, width: whole.width, height: bottom - top }, spot };
}
