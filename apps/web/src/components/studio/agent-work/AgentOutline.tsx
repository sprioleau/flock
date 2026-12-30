"use client";

import "./agent-outline.css";
import { useEffect, useMemo, useRef } from "react";
import { CANVAS_ZOOM_CHANGE_EVENT } from "../canvas-zoom-event";
import { LAND_MS, type AgentBlockPhase } from "./agent-work-store";
import {
  buildColorRamp,
  getOutlineSegments,
  getRampColor,
  getTurn,
  type OutlineBox,
} from "./turning-gradient";

/*
  The outline round the block an agent is editing: one gradient along the
  whole stroke, with a soft glow at its two end points as they travel round.
  "landing" lets the outline lift off the new version and fade. With reduced
  motion it holds still.
*/

/*
  Screen px. REACH_PX matches --agent-outline-reach in agent-outline.css.
*/
const REACH_PX = 18;
const STAND_OFF_PX = 5;
const STROKE_PX = 2.5;
const CORNER_PX = 7;
const GLOW_REST_PX = 2;
const GLOW_PEAK_PX = 6;
const LIFT_PX = 5;
const SEAM_OVERLAP = 0.2;
const STILL_SECONDS = 0.7;

interface Layer {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
}

function getLayer(canvas: HTMLCanvasElement | null): Layer | null {
  const context = canvas?.getContext("2d") ?? null;
  return canvas === null || context === null ? null : { canvas, context };
}

/*
  Clears the layer and leaves it drawing in screen px.
*/
function prepareLayer({ canvas, context }: Layer, { width, height }: { width: number; height: number }): void {
  const ratio = window.devicePixelRatio;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
}

export function AgentOutline({
  phase,
  gradient,
  shouldStandOff = false,
}: {
  phase: Exclude<AgentBlockPhase, "settled">;
  gradient: readonly string[];
  /*
    Draw a little outside the block, so the stroke never touches the words.
  */
  shouldStandOff?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLCanvasElement>(null);
  const strokeRef = useRef<HTMLCanvasElement>(null);
  const gradientKey = gradient.join("|");
  const ramp = useMemo(() => buildColorRamp(gradientKey.split("|")), [gradientKey]);
  const isLanding = phase === "landing";

  useEffect(() => {
    const root = rootRef.current;
    const glow = getLayer(glowRef.current);
    const stroke = getLayer(strokeRef.current);
    if (root === null || glow === null || stroke === null) {
      return;
    }
    const element = root;
    const layers = { glow, stroke };
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const canvasRoot = root.closest<HTMLElement>("[data-dnd-canvas-root]");
    const startedAtMs = performance.now();
    let frameId = 0;

    /*
      A block that fills the email's width has no room beside it: the frame
      would clip a stroke drawn there.
    */
    function getStandOff(): number {
      if (!shouldStandOff || canvasRoot === null) {
        return 0;
      }
      const block = element.getBoundingClientRect();
      const frame = canvasRoot.getBoundingClientRect();
      const hasRoom = block.left - frame.left >= STAND_OFF_PX && frame.right - block.right >= STAND_OFF_PX;
      return hasRoom ? STAND_OFF_PX : 0;
    }

    function draw(timeMs: number): void {
      const isStill = motionQuery.matches;
      const zoom = Number.parseFloat(getComputedStyle(element).getPropertyValue("--canvas-zoom")) || 1;
      const width = element.clientWidth * zoom;
      const height = element.clientHeight * zoom;
      const size = { width: width + 2 * REACH_PX, height: height + 2 * REACH_PX };
      prepareLayer(layers.glow, size);
      prepareLayer(layers.stroke, size);

      const landed = isLanding && !isStill ? Math.min(1, Math.max(0, (timeMs - startedAtMs) / LAND_MS)) : 0;
      const outset = getStandOff() - STROKE_PX / 2 + LIFT_PX * (1 - (1 - landed) ** 3);
      const box: OutlineBox = {
        x: REACH_PX - outset,
        y: REACH_PX - outset,
        width: width + 2 * outset,
        height: height + 2 * outset,
        radius: CORNER_PX + Math.max(0, outset),
      };
      const segments = getOutlineSegments(box, getTurn(isStill ? STILL_SECONDS : timeMs / 1000));

      /*
        The glow only falls outside, so it never washes over the content.
      */
      layers.glow.context.save();
      const outside = new Path2D();
      outside.rect(0, 0, size.width, size.height);
      outside.roundRect(box.x, box.y, box.width, box.height, box.radius);
      layers.glow.context.clip(outside, "evenodd");
      layers.stroke.context.lineWidth = STROKE_PX + 2;
      for (const segment of segments) {
        const color = getRampColor(ramp, segment.hue);
        layers.glow.context.lineWidth = 2 * (GLOW_REST_PX + (GLOW_PEAK_PX - GLOW_REST_PX) * segment.glow);
        for (const { context } of [layers.glow, layers.stroke]) {
          context.strokeStyle = color;
          context.beginPath();
          context.moveTo(segment.fromX, segment.fromY);
          /*
            A little past the end, so no seam shows between segments.
          */
          context.lineTo(
            segment.toX + (segment.toX - segment.fromX) * SEAM_OVERLAP,
            segment.toY + (segment.toY - segment.fromY) * SEAM_OVERLAP,
          );
          context.stroke();
        }
      }
      layers.glow.context.restore();

      /*
        The color goes down a little wide, then one clean outline cuts it to
        size, so the edges carry no trace of the segments.
      */
      layers.stroke.context.globalCompositeOperation = "destination-in";
      layers.stroke.context.lineWidth = STROKE_PX;
      layers.stroke.context.beginPath();
      layers.stroke.context.roundRect(box.x, box.y, box.width, box.height, box.radius);
      layers.stroke.context.stroke();
      layers.stroke.context.globalCompositeOperation = "source-over";
    }

    function loop(timeMs: number): void {
      draw(timeMs);
      if (!motionQuery.matches) {
        frameId = requestAnimationFrame(loop);
      }
    }
    function restart(): void {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(loop);
    }

    restart();
    motionQuery.addEventListener("change", restart);
    /*
      A still outline repaints only when its block changes size.
    */
    const observer = new ResizeObserver(() => {
      if (motionQuery.matches) restart();
    });
    observer.observe(element);
    window.addEventListener(CANVAS_ZOOM_CHANGE_EVENT, restart);
    return () => {
      cancelAnimationFrame(frameId);
      motionQuery.removeEventListener("change", restart);
      window.removeEventListener(CANVAS_ZOOM_CHANGE_EVENT, restart);
      observer.disconnect();
    };
  }, [ramp, isLanding, shouldStandOff]);

  return (
    <div ref={rootRef} className="agent-outline" data-phase={phase} data-testid="agent-outline">
      <canvas ref={glowRef} data-layer="glow" />
      <canvas ref={strokeRef} data-layer="stroke" />
    </div>
  );
}
