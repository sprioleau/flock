/*
  The agent pointer: a 34px Figma-style arrow with a notch and rounded
  joins, filled with the agent's color (approved presence direction,
  2026-12). The white outline belongs to the pointer only; the label pill
  next to it has none.

  The path is drawn twice in one 56x56 viewBox, rendered at 34px: first as a thick white stroke
  (the outline), then in the agent color with a thin stroke of the same
  color so the joins stay round. The arrow's tip sits at (8, 7) in the box,
  so the svg is shifted by AGENT_POINTER_TIP_OFFSET_PX to put the tip
  exactly on the resolved point.
*/

const VIEWBOX_SIZE = 56;

export const AGENT_POINTER_SIZE_PX = 34;

const POINTER_PATH = "M8 7 L18 47 L26 31 L46 25 Z";

export function AgentPointer({ color }: { color: string }) {
  return (
    <svg
      className="flock-persona-cursor__pointer"
      width={AGENT_POINTER_SIZE_PX}
      height={AGENT_POINTER_SIZE_PX}
      viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
      fill="none"
      aria-hidden
    >
      <path d={POINTER_PATH} fill="white" stroke="white" strokeWidth={10} strokeLinejoin="round" />
      <path d={POINTER_PATH} fill={color} stroke={color} strokeWidth={4} strokeLinejoin="round" />
    </svg>
  );
}
