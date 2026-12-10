"use client";

import { useReactFlow, useStore } from "@xyflow/react";
import {
  Grid3x3Icon,
  LockIcon,
  LockOpenIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
  BrushCleaningIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButtonTooltip } from "@/components/ui/icon-button-tooltip";
import { FLOW_TOOLTIP_DELAY_MS } from "./flow-tooltip";

/*
  The bottom-right canvas controls, laid out like the email canvas zoom
  pill: zoom out, the zoom level (double-click to fit), zoom in and fit.
  Next to them, Clean up and the snap to grid switch side by side, then
  the lock.
*/

export const FLOW_FIT_VIEW_OPTIONS = { padding: 0.2, maxZoom: 1, duration: 300 };

export function FlowCanvasControls({
  layout,
  lock,
}: {
  layout: { isSnapEnabled: boolean; setIsSnapEnabled: (isEnabled: boolean) => void; onCleanUp: () => void };
  lock: { isLocked: boolean; setIsLocked: (isLocked: boolean) => void };
}) {
  const reactFlow = useReactFlow();
  const zoomPercent = useStore((state) => Math.round(state.transform[2] * 100));
  function fitView() {
    void reactFlow.fitView(FLOW_FIT_VIEW_OPTIONS);
  }
  return (
    <div
      role="toolbar"
      aria-label="Canvas controls"
      className="absolute right-4 bottom-4 flex h-12 items-center gap-0.5 rounded-xl border bg-background/95 px-1.5 shadow-lg backdrop-blur"
    >
      <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Zoom out">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => void reactFlow.zoomOut({ duration: 150 })}>
          <MinusIcon />
        </Button>
      </IconButtonTooltip>
      <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Double-click to fit">
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Zoom percentage: ${zoomPercent}%`}
          className="min-w-16 justify-center px-2 font-mono tabular-nums"
          onDoubleClick={fitView}
        >
          {zoomPercent}%
        </Button>
      </IconButtonTooltip>
      <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Zoom in">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => void reactFlow.zoomIn({ duration: 150 })}>
          <PlusIcon />
        </Button>
      </IconButtonTooltip>
      <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Fit to screen">
        <Button variant="ghost" size="icon-sm" aria-label="Fit to screen" onClick={fitView}>
          <MaximizeIcon />
        </Button>
      </IconButtonTooltip>

      <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />

      <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label="Clean up layout">
        <Button variant="ghost" size="icon-sm" aria-label="Clean up layout" onClick={layout.onCleanUp}>
          <BrushCleaningIcon />
        </Button>
      </IconButtonTooltip>
      <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label={layout.isSnapEnabled ? "Snap to grid: on" : "Snap to grid: off"}>
        <Button
          variant={layout.isSnapEnabled ? "secondary" : "ghost"}
          size="icon-sm"
          aria-label="Snap to grid"
          aria-pressed={layout.isSnapEnabled}
          onClick={() => layout.setIsSnapEnabled(!layout.isSnapEnabled)}
        >
          <Grid3x3Icon />
        </Button>
      </IconButtonTooltip>

      <span className="mx-1 h-6 w-px bg-border" aria-hidden="true" />

      <IconButtonTooltip delay={FLOW_TOOLTIP_DELAY_MS} label={lock.isLocked ? "Unlock canvas" : "Lock canvas"}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={lock.isLocked ? "Unlock canvas" : "Lock canvas"}
          aria-pressed={lock.isLocked}
          onClick={() => lock.setIsLocked(!lock.isLocked)}
        >
          {lock.isLocked ? <LockIcon /> : <LockOpenIcon />}
        </Button>
      </IconButtonTooltip>
    </div>
  );
}
