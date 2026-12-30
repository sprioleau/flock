"use client";

import { useState, type PointerEvent as ReactPointerEvent } from "react";
import { MAX_POINTED_AREAS } from "@/lib/pointing/pointed-context";
import { useVoiceModeStore } from "../voice-mode/voice-mode-store";
import { AreaBox, CLICK_SLOP_PX, pickArea, readBlockRectAt, toRect, usePlacedAreas } from "./AreaPickLayer";
import { CanvasPointerLayer } from "./CanvasPointerLayer";
import { readArea, summarizeArea } from "./read-area";
import { usePointingStore } from "./pointing-store";

/*
  While Space is held to talk, the pointer marks things for the agent
  instead of moving the canvas: a click marks the exact block under it and
  a drag marks an area. What is marked goes with the words when they are
  sent. Scrolling and zooming still reach the canvas.
*/
export function HoldPointLayer() {
  const isHolding = useVoiceModeStore((state) => state.isOn && state.phase === "listening");
  return isHolding ? <HoldPointer /> : null;
}

function HoldPointer() {
  const areas = usePointingStore((state) => state.areas);
  const placed = usePlacedAreas(areas);
  const [drag, setDrag] = useState<{ from: { x: number; y: number }; to: { x: number; y: number } } | null>(null);
  const dragged = drag === null ? null : toRect(drag);
  const live = dragged === null ? null : readArea(dragged);

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || areas.length >= MAX_POINTED_AREAS) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = { x: event.clientX, y: event.clientY };
    setDrag({ from: point, to: point });
  }

  function handlePointerUp() {
    if (drag === null || dragged === null) {
      return;
    }
    setDrag(null);
    if (Math.max(dragged.width, dragged.height) > CLICK_SLOP_PX) {
      pickArea(dragged);
      return;
    }
    const blockRect = readBlockRectAt(drag.from);
    if (blockRect !== null) {
      pickArea(blockRect);
    }
  }

  return (
    <CanvasPointerLayer
      label="Click or drag over what you mean"
      testId="hold-point-layer"
      onPointerDown={handlePointerDown}
      onPointerMove={(event) => {
        if (drag !== null) {
          setDrag({ ...drag, to: { x: event.clientX, y: event.clientY } });
        }
      }}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => setDrag(null)}
    >
      <div className="pointer-events-none fixed inset-0">
        {areas.map((picked, index) => {
          const rect = placed[picked.id];
          return rect === undefined ? null : (
            <AreaBox key={picked.id} rect={rect} label={areas.length > 1 ? `${index + 1} · ${summarizeArea(picked.area)}` : summarizeArea(picked.area)} />
          );
        })}
        {live === null ? (
          dragged === null ? null : <AreaBox rect={dragged} label="" />
        ) : (
          <AreaBox rect={live.onScreen} label={summarizeArea(live.area)} isLive />
        )}
      </div>
    </CanvasPointerLayer>
  );
}
