import { formatCssColor, mixInOklab, parseCssColor, type RgbaColor } from "@/lib/email-dark-mode/color";

/*
  The maths behind AgentOutline: a gradient painted along a rounded outline
  between two end points that sit opposite each other and travel round it.
  Position is measured along the stroke, so the end points move at one speed
  on a wide heading and a tall picture alike.
*/

export interface OutlineBox {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export interface OutlineSegment {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /*
    How far through the gradient, 0 at one end point and 1 at the other.
  */
  hue: number;
  /*
    1 at an end point, easing to 0 a short way along the outline.
  */
  glow: number;
}

const TAU = Math.PI * 2;
const LAP_SECONDS = 4.8;
/*
  How far an end point's glow reaches each way, as a share of the outline.
*/
const GLOW_REACH = 0.13;
const SEGMENT_PX = 3;
const RAMP_STEPS = 48;

function getUsableRadius(box: OutlineBox): number {
  return Math.max(0, Math.min(box.radius, box.width / 2, box.height / 2));
}

export function getOutlineLength(box: OutlineBox): number {
  const radius = getUsableRadius(box);
  return 2 * (box.width + box.height - 4 * radius) + TAU * radius;
}

/*
  The point a distance along the outline, clockwise from the start of the
  top edge.
*/
export function getOutlinePoint(box: OutlineBox, distance: number): { x: number; y: number } {
  const radius = getUsableRadius(box);
  const quarter = (Math.PI / 2) * radius;
  const across = box.width - 2 * radius;
  const down = box.height - 2 * radius;
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const length = getOutlineLength(box);
  let rest = ((distance % length) + length) % length;
  const sides = [
    { side: across, x: box.x + radius, y: box.y, stepX: 1, stepY: 0, centerX: right - radius, centerY: box.y + radius },
    { side: down, x: right, y: box.y + radius, stepX: 0, stepY: 1, centerX: right - radius, centerY: bottom - radius },
    { side: across, x: right - radius, y: bottom, stepX: -1, stepY: 0, centerX: box.x + radius, centerY: bottom - radius },
    { side: down, x: box.x, y: bottom - radius, stepX: 0, stepY: -1, centerX: box.x + radius, centerY: box.y + radius },
  ];
  for (const [index, side] of sides.entries()) {
    if (rest <= side.side) {
      return { x: side.x + side.stepX * rest, y: side.y + side.stepY * rest };
    }
    rest -= side.side;
    if (rest < quarter) {
      const angle = -Math.PI / 2 + (index * Math.PI) / 2 + rest / radius;
      return { x: side.centerX + radius * Math.cos(angle), y: side.centerY + radius * Math.sin(angle) };
    }
    rest -= quarter;
  }
  return { x: sides[0].x, y: sides[0].y };
}

/*
  Where the first end point is, in laps. A slight ease within each lap keeps
  the motion from feeling like a machine.
*/
export function getTurn(seconds: number): number {
  const laps = seconds / LAP_SECONDS;
  return laps + 0.02 * Math.sin(laps * TAU * 2);
}

function smooth(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  return clamped * clamped * (3 - 2 * clamped);
}

export function getOutlineSegments(box: OutlineBox, turn: number): OutlineSegment[] {
  const length = getOutlineLength(box);
  const count = Math.max(24, Math.ceil(length / SEGMENT_PX));
  const segments: OutlineSegment[] = [];
  let from = getOutlinePoint(box, 0);
  for (let index = 0; index < count; index++) {
    const to = getOutlinePoint(box, (length * (index + 1)) / count);
    const lapsApart = (((index + 0.5) / count - turn) % 1 + 1) % 1;
    /*
      0 at the first end point, 0.5 at the second.
    */
    const apart = Math.min(lapsApart, 1 - lapsApart);
    const nearest = Math.min(apart, 0.5 - apart) / GLOW_REACH;
    segments.push({
      fromX: from.x,
      fromY: from.y,
      toX: to.x,
      toY: to.y,
      hue: smooth((apart * 2 - 0.1) / 0.8),
      glow: nearest < 1 ? Math.cos((nearest * Math.PI) / 2) ** 2 : 0,
    });
    from = to;
  }
  return segments;
}

/*
  Flock's own colours: the primary indigo through violet to pink, a step
  quieter than full strength.
*/
export const FLOCK_GRADIENT = ["#5a47ee", "#8f69ee", "#d45fdd", "#f47ca3"] as const;

/*
  Another agent keeps its own colour, running into a lighter tint of it.
*/
export function getAgentGradient(color: string): string[] {
  const base = parseCssColor(color);
  if (base === null) {
    return [...FLOCK_GRADIENT];
  }
  const tint = mixInOklab({ from: base, to: { r: 255, g: 255, b: 255, a: 1 }, amount: 0.5 });
  return [formatCssColor(base), formatCssColor(tint)];
}

/*
  The gradient as ready-made canvas colours, so a frame does no colour maths.
*/
export function buildColorRamp(stops: readonly string[]): string[] {
  const colors = stops.map(parseCssColor).filter((color): color is RgbaColor => color !== null);
  if (colors.length === 0) {
    return buildColorRamp(FLOCK_GRADIENT);
  }
  return Array.from({ length: RAMP_STEPS + 1 }, (_, step) => {
    const position = (step / RAMP_STEPS) * (colors.length - 1);
    const index = Math.min(Math.floor(position), Math.max(0, colors.length - 2));
    const to = colors[index + 1] ?? colors[index];
    return formatCssColor(mixInOklab({ from: colors[index], to, amount: position - index }));
  });
}

export function getRampColor(ramp: readonly string[], hue: number): string {
  return ramp[Math.round(hue * (ramp.length - 1))];
}
