"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { SparklesIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { CANVAS_ZOOM_CHANGE_EVENT } from "../canvas-zoom-event";
import type { AgentBlockPhase } from "./agent-work-store";

/*
  "Flock is editing", at screen size on the block's top right corner. It
  stands above the block, clear of the selection outline and level with the
  selection's name tag on the left, and moves inside the block when the email
  has no room above it (the frame would clip it).
*/

/*
  The tag plus its gap, in screen px.
*/
const ROOM_NEEDED_PX = 32;

export function AgentEditingTag({
  name,
  color,
  phase = "working",
  icon,
}: {
  name: string;
  color: string;
  phase?: Exclude<AgentBlockPhase, "settled">;
  icon?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [isInside, setIsInside] = useState(false);

  useLayoutEffect(() => {
    function measure(): void {
      const block = ref.current?.closest<HTMLElement>("[data-block-id]") ?? null;
      const canvasRoot = block?.closest<HTMLElement>("[data-dnd-canvas-root]") ?? null;
      if (block !== null && canvasRoot !== null) {
        setIsInside(block.getBoundingClientRect().top - canvasRoot.getBoundingClientRect().top < ROOM_NEEDED_PX);
      }
    }
    measure();
    window.addEventListener(CANVAS_ZOOM_CHANGE_EVENT, measure);
    return () => window.removeEventListener(CANVAS_ZOOM_CHANGE_EVENT, measure);
  }, []);

  return (
    <div
      ref={ref}
      className={cn("absolute right-0", isInside ? "top-0 p-1.5" : "bottom-full pb-2")}
      style={
        {
          transform: "scale(calc(1 / var(--canvas-zoom, 1)))",
          transformOrigin: isInside ? "top right" : "bottom right",
        } as CSSProperties
      }
    >
      <span
        className={cn(
          "flex h-[22px] items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-[11px] font-semibold text-white shadow-sm",
          "transition-opacity duration-300 starting:opacity-0",
          phase !== "working" && "opacity-0",
          phase === "landing" && "delay-300",
        )}
        style={{ backgroundColor: color }}
        data-testid="agent-editing-tag"
      >
        {icon ?? <SparklesIcon className="size-3 shrink-0" />}
        {name} is editing
      </span>
    </div>
  );
}
