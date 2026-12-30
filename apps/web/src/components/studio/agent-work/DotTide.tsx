"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

/*
  Dot tide: a calm grid of dots that swells as a wave rolls through it. The
  agent-working mark in the chat (a small glyph) and in a draft's header (a
  strip that fills the free space beside the name). Painted on a canvas so a
  wide strip stays one element. With reduced motion the wave holds still.
*/

const TAU = Math.PI * 2;

interface PaintInput {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
  seconds: number;
}

interface Dot {
  x: number;
  y: number;
  radius: number;
  alpha: number;
}

function paintDot(context: CanvasRenderingContext2D, { x, y, radius, alpha }: Dot): void {
  context.globalAlpha = alpha;
  context.beginPath();
  context.arc(x, y, radius, 0, TAU);
  context.fill();
}

const GLYPH_PITCH_PX = 4.6;

function paintGlyph({ context, width, height, seconds }: PaintInput): void {
  for (let column = 0; column < 5; column++) {
    for (let row = 0; row < 3; row++) {
      const swell = Math.pow(0.5 + 0.5 * Math.sin(seconds * 3.1 - column * 0.9 - row * 0.45), 1.6);
      paintDot(context, {
        x: width / 2 + (column - 2) * GLYPH_PITCH_PX,
        y: height / 2 + (row - 1) * GLYPH_PITCH_PX,
        radius: 0.75 + 1.15 * swell,
        alpha: 0.34 + 0.66 * swell,
      });
    }
  }
}

const STRIP_PITCH_PX = 5.8;

/*
  Right to left from the header's controls, fading out toward the name.
*/
function paintStrip({ context, width, height, seconds }: PaintInput): void {
  const period = Math.max(130, width * 0.9);
  for (let x = width - 3; x > 3; x -= STRIP_PITCH_PX) {
    const ramp = Math.min(1, x / (width * 0.4));
    const fade = ramp * ramp * (3 - 2 * ramp);
    for (let row = 0; row < 3; row++) {
      const swell = Math.pow(0.5 + 0.5 * Math.cos(((x - row * 5 - seconds * 58) / period) * TAU), 2.4);
      paintDot(context, {
        x,
        y: height / 2 + (row - 1) * STRIP_PITCH_PX,
        radius: 0.75 + 1.5 * swell,
        alpha: fade * (0.24 + 0.76 * swell),
      });
    }
  }
}

const PAINTERS = { glyph: paintGlyph, strip: paintStrip };

export function DotTide({ variant, className }: { variant: keyof typeof PAINTERS; className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d") ?? null;
    if (canvas === null || context === null) {
      return;
    }
    const element = canvas;
    const paintContext = context;
    const paint = PAINTERS[variant];
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frameId = 0;

    function draw(timeMs: number): void {
      const width = element.clientWidth;
      const height = element.clientHeight;
      const ratio = window.devicePixelRatio;
      const pixelWidth = Math.round(width * ratio);
      const pixelHeight = Math.round(height * ratio);
      if (element.width !== pixelWidth || element.height !== pixelHeight) {
        element.width = pixelWidth;
        element.height = pixelHeight;
      }
      paintContext.setTransform(ratio, 0, 0, ratio, 0, 0);
      paintContext.clearRect(0, 0, width, height);
      paintContext.fillStyle = getComputedStyle(element).color;
      paint({ context: paintContext, width, height, seconds: motionQuery.matches ? 0.6 : timeMs / 1000 });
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
      A still wave repaints only when its box changes.
    */
    const observer = new ResizeObserver(() => {
      if (motionQuery.matches) restart();
    });
    observer.observe(element);
    return () => {
      cancelAnimationFrame(frameId);
      motionQuery.removeEventListener("change", restart);
      observer.disconnect();
    };
  }, [variant]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className={cn("block text-agent-working", variant === "glyph" && "h-4 w-6 shrink-0", className)}
      data-agent-dot-tide={variant}
    />
  );
}
