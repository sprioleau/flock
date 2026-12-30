"use client";

import "./agent-sheen.css";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { AgentBlockPhase } from "./agent-work-store";

/*
  Screen px; matches [data-stand-off] in agent-sheen.css.
*/
const STAND_OFF_PX = 5;

/*
  Sheen: one band of light passing over the block an agent is editing, along
  its edge and faintly across its content. "landing" is a single brighter
  pass over the new version with a ring that lifts off it.
*/
export function AgentSheen({
  phase,
  color,
  isImage = false,
  shouldStandOff = false,
}: {
  phase: Exclude<AgentBlockPhase, "settled">;
  color: string;
  /*
    A picture needs a white glint: a tint alone gets lost in it.
  */
  isImage?: boolean;
  /*
    Draw the edge a little outside the block, so it never touches the words.
  */
  shouldStandOff?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hasRoom, setHasRoom] = useState(false);

  /*
    A block that fills the email's width has no room beside it: the frame
    would clip the edge there.
  */
  useLayoutEffect(() => {
    const block = ref.current?.closest<HTMLElement>("[data-block-id]") ?? null;
    const canvasRoot = block?.closest<HTMLElement>("[data-dnd-canvas-root]") ?? null;
    if (block !== null && canvasRoot !== null) {
      const blockRect = block.getBoundingClientRect();
      const rootRect = canvasRoot.getBoundingClientRect();
      setHasRoom(
        blockRect.left - rootRect.left >= STAND_OFF_PX && rootRect.right - blockRect.right >= STAND_OFF_PX,
      );
    }
  }, []);

  return (
    <div
      ref={ref}
      className="agent-sheen"
      style={{ "--agent-sheen-color": color } as CSSProperties}
      data-phase={phase}
      data-stand-off={(shouldStandOff && hasRoom) || undefined}
      data-on-image={isImage || undefined}
      data-testid="agent-sheen"
    />
  );
}
