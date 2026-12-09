import { intersectRects, isPointInRect, type ScreenPoint, type ScreenRect } from "@/lib/suggestions/agent-handoff";

/*
  Where an agent's presence cursor is on screen, read from the DOM, for the
  suggestion hand-off (the cursor itself flies to the inbox and back).
*/

const ACTIVE_FRAME_SELECTOR = '[data-testid="draft-frame"][data-active="true"]';

/*
  The arrow's tip sits at (8, 7) of AgentPointer's 56 unit viewBox.
*/
const TIP_X_FRACTION = 8 / 56;
const TIP_Y_FRACTION = 7 / 56;

/*
  Whether this cursor belongs to the frame being edited. Every draft frame
  draws its own canvas, and only the active frame's cursor may fly.
*/
export function isInActiveFrame(element: HTMLElement): boolean {
  const frame = element.closest<HTMLElement>('[data-testid="draft-frame"]');
  return frame === null || frame.dataset.active === "true";
}

/*
  The agent's presence cursor in the active frame (or the only canvas).
*/
export function findAgentCursorElement(personaSlug: string): HTMLElement | null {
  const root = document.querySelector(ACTIVE_FRAME_SELECTOR) ?? document;
  return root.querySelector<HTMLElement>(
    `[data-testid="persona-cursor"][data-persona-slug="${CSS.escape(personaSlug)}"]`,
  );
}

/*
  The part of the viewport where `element` can actually be seen: every
  scrolling or overflow-hidden ancestor (the canvas scrollport, the
  cursor overlay) cuts it down. Null when nothing is left.
*/
function readVisibleBounds(element: HTMLElement): ScreenRect | null {
  let bounds: ScreenRect | null = {
    left: 0,
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
  };
  let ancestor = element.parentElement;
  while (ancestor !== null && bounds !== null) {
    const style = getComputedStyle(ancestor);
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      const rect = ancestor.getBoundingClientRect();
      bounds = intersectRects(bounds, rect);
    }
    ancestor = ancestor.parentElement;
  }
  return bounds;
}

/*
  The cursor's tip where it is drawn right now (mid-glide included), or
  null when a person could not see it: hidden, not drawn in place (already
  flying) or clipped away by the canvas.
*/
export function readVisibleCursorTip(cursorElement: HTMLElement): ScreenPoint | null {
  if (cursorElement.dataset.isVisible !== "true") {
    return null;
  }
  const pointer = cursorElement.querySelector<SVGElement>(".flock-persona-cursor__pointer");
  if (pointer === null) {
    return null;
  }
  const rect = pointer.getBoundingClientRect();
  if (rect.width === 0) {
    return null;
  }
  const tip = {
    x: rect.left + rect.width * TIP_X_FRACTION,
    y: rect.top + rect.height * TIP_Y_FRACTION,
  };
  const bounds = readVisibleBounds(cursorElement);
  return bounds !== null && isPointInRect(tip, bounds) ? tip : null;
}

/*
  Where the cursor is headed (its resting tip, not a mid-glide one) and
  whether a person would see it there. This is the work spot a flying
  cursor returns to.
*/
export function readRestingCursorTip(
  cursorElement: HTMLElement,
): { tip: ScreenPoint; isShown: boolean } | null {
  const overlay = cursorElement.parentElement;
  const tipLeft = Number(cursorElement.dataset.tipLeft);
  const tipTop = Number(cursorElement.dataset.tipTop);
  if (overlay === null || !Number.isFinite(tipLeft) || !Number.isFinite(tipTop)) {
    return null;
  }
  const overlayRect = overlay.getBoundingClientRect();
  const zoom = overlay.offsetWidth > 0 ? overlayRect.width / overlay.offsetWidth : 1;
  const shiftPx = Number.parseFloat(cursorElement.style.getPropertyValue("--cursor-shift-x")) || 0;
  const tip = { x: overlayRect.left + tipLeft * zoom + shiftPx, y: overlayRect.top + tipTop * zoom };
  const bounds = readVisibleBounds(cursorElement);
  return {
    tip,
    isShown:
      cursorElement.dataset.isVisible === "true" && bounds !== null && isPointInRect(tip, bounds),
  };
}
