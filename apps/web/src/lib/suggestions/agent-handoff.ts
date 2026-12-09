/*
  The suggestion hand-off, minus the DOM: which agents should fly now,
  whether a hand-off flies at all, and the arc it flies along.

  Each agent is ONE cursor. When it has suggestions to hand in, its own
  presence cursor travels from where it is to the toolbar inbox, drops them
  off and goes back to work. Nothing is cloned, so a hand-off only flies
  when that cursor is actually on screen and the inbox button is too; in
  every other case (and always with reduced motion) the suggestions simply
  land and the badge counts up.
*/

export interface ScreenRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface ViewportSize {
  width: number;
  height: number;
}

/*
  The part of `rect` that is inside `bounds`, or null when nothing is.
*/
export function intersectRects(rect: ScreenRect, bounds: ScreenRect): ScreenRect | null {
  const left = Math.max(rect.left, bounds.left);
  const top = Math.max(rect.top, bounds.top);
  const right = Math.min(rect.right, bounds.right);
  const bottom = Math.min(rect.bottom, bounds.bottom);
  return right > left && bottom > top ? { left, top, right, bottom } : null;
}

export function isPointInRect(point: ScreenPoint, rect: ScreenRect): boolean {
  return (
    point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
  );
}

export type HandoffMode = "fly" | "land";

/*
  Fly only when a person could watch the whole trip: motion is allowed,
  the agent's cursor tip is on screen (null when it is hidden, clipped by
  the canvas or not rendered at all) and the inbox button is laid out and
  inside the viewport (a collapsed toolbar gives it no size).
*/
export function decideHandoffMode({
  isReducedMotion,
  cursorTip,
  inboxRect,
  viewport,
}: {
  isReducedMotion: boolean;
  cursorTip: ScreenPoint | null;
  inboxRect: ScreenRect | null;
  viewport: ViewportSize;
}): HandoffMode {
  if (isReducedMotion || cursorTip === null || inboxRect === null) {
    return "land";
  }
  const screen = { left: 0, top: 0, right: viewport.width, bottom: viewport.height };
  const isInboxShown =
    inboxRect.right > inboxRect.left &&
    inboxRect.bottom > inboxRect.top &&
    intersectRects(inboxRect, screen) !== null;
  return isInboxShown && isPointInRect(cursorTip, screen) ? "fly" : "land";
}

/*
  The agents that should set off now: every agent with a suggestion still
  to hand in that is not already on a trip, in arrival order. An agent
  already flying picks up later suggestions on its next trip (or carries
  them on this one, if they arrive before it reaches the inbox).
*/
export function getAgentsReadyToFly({
  arrivals,
  flyingSlugs,
}: {
  arrivals: ReadonlyArray<{ personaSlug: string }>;
  flyingSlugs: readonly string[];
}): string[] {
  const ready: string[] = [];
  for (const { personaSlug } of arrivals) {
    if (!flyingSlugs.includes(personaSlug) && !ready.includes(personaSlug)) {
      ready.push(personaSlug);
    }
  }
  return ready;
}

const ARC_BOW_PX = 80;
const VIEWPORT_MARGIN_PX = 24;

/*
  The arc's midpoint: halfway along the straight line, pushed sideways
  (perpendicular to it, toward the bottom of the screen) and clamped inside
  the viewport, so the trip reads as a swoop rather than a slide. The inbox
  sits at the very top, so bowing upward would leave the screen.
*/
export function getArcMidpoint({
  from,
  to,
  viewport,
}: {
  from: ScreenPoint;
  to: ScreenPoint;
  viewport: ViewportSize;
}): ScreenPoint {
  const deltaX = to.x - from.x;
  const deltaY = to.y - from.y;
  const length = Math.hypot(deltaX, deltaY) || 1;
  const sign = deltaX >= 0 ? 1 : -1;
  const midX = (from.x + to.x) / 2 + (-deltaY / length) * ARC_BOW_PX * sign;
  const midY = (from.y + to.y) / 2 + (deltaX / length) * ARC_BOW_PX * sign;
  return {
    x: Math.min(Math.max(midX, VIEWPORT_MARGIN_PX), viewport.width - VIEWPORT_MARGIN_PX),
    y: Math.min(Math.max(midY, VIEWPORT_MARGIN_PX), viewport.height - VIEWPORT_MARGIN_PX),
  };
}
