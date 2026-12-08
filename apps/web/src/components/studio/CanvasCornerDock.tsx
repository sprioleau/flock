"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { CANVAS_DOCK_CLEARANCE_PX, CANVAS_DOCK_OFFSET_PX } from "./canvas-pill/CanvasPill";
import { CanvasDockRow } from "./canvas-pill/CanvasDockRow";
import { useDockSheetInsets } from "./canvas-pill/dock-sheet-insets";
import { ClaimCanvasCta } from "./ClaimCanvasCta";
import { AgentReviewPrompt } from "./demo-brands/AgentReviewPrompt";
import { DemoBrandSwitcher } from "./demo-brands/DemoBrandSwitcher";
import { SettingsFab } from "./demo/SettingsFab";

/*
  The canvas's pill dock: it owns BOTH bottom corners of the canvas.

  Bottom-left: the demo brand switcher, then "Save your work". Bottom-right:
  the draft arrows and zoom pill (passed in as `trailing`, because the canvas
  owns zoom and the active draft), then the settings gear, with the agents'
  "Can we review this email?" offer stacked directly above them.

  Both corners are children of ONE flex row, so they cannot overlap: when the
  canvas narrows the left pills collapse to their icons first (container
  queries on `dock`), and if the two groups still do not fit the right group
  wraps onto a line above instead of sliding under the left one.

  Open docked sheets (History, Replay, the op inspector) slide over the
  canvas, so the row is inset by whatever they cover (useDockSheetInsets).

  The canvas keeps the strip under the dock free: `onReservedHeightChange`
  reports how tall the dock currently is (it grows while the review offer is
  open) so the scroller can pad its content by that much.

  Every layer ignores the pointer except the pills themselves, so the canvas
  stays draggable between and around them.
*/
export function CanvasCornerDock({
  trailing,
  onReservedHeightChange,
}: {
  trailing?: ReactNode;
  onReservedHeightChange?: (heightPx: number) => void;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const insets = useDockSheetInsets(areaRef);

  useEffect(() => {
    const row = rowRef.current;
    if (row === null || onReservedHeightChange === undefined) {
      return;
    }
    const observer = new ResizeObserver(() => {
      onReservedHeightChange(
        Math.ceil(row.offsetHeight) + CANVAS_DOCK_OFFSET_PX + CANVAS_DOCK_CLEARANCE_PX,
      );
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, [onReservedHeightChange]);

  return (
    <div ref={areaRef} className="pointer-events-none absolute inset-0 z-30">
      <CanvasDockRow
        rowRef={rowRef}
        insets={insets}
        leading={
          <>
            <DemoBrandSwitcher />
            <ClaimCanvasCta />
          </>
        }
        above={<AgentReviewPrompt />}
        trailing={
          <>
            {trailing}
            <SettingsFab />
          </>
        }
      />
    </div>
  );
}
