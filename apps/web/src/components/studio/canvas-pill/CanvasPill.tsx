"use client";

import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/*
  One shell for everything that floats over the canvas.

  Before this, the claim card, the demo brand switcher, the zoom pill, the
  review offer and the settings gear each carried their own copy of a
  surface recipe (radius, border, translucency, blur, shadow) and drifted
  apart. The surface is OPAQUE on purpose: a translucent pill picks up the
  email behind it and its muted caption fails contrast.

  Sizes:
  - dock (48px): the bottom corner pills (CanvasCornerDock).
  - chip (24px): small status chips.
*/
export const CANVAS_PILL_SURFACE_CLASS_NAME = "rounded-xl border bg-background shadow-lg";

/*
  Geometry the canvas reserves for the dock: the pills sit this far above
  the canvas's bottom edge and are this tall.
*/
export const CANVAS_DOCK_HEIGHT_PX = 48;
export const CANVAS_DOCK_OFFSET_PX = 16;
/*
  Breathing room between the top of the dock and the content the canvas
  lets the visitor scroll down to.
*/
export const CANVAS_DOCK_CLEARANCE_PX = 16;

/*
  Where the talk bar sits above the canvas dock, for holding Space and for
  recording alike.
*/
export const TALK_BAR_BOTTOM_PX = CANVAS_DOCK_OFFSET_PX + CANVAS_DOCK_HEIGHT_PX + CANVAS_DOCK_CLEARANCE_PX;


const CANVAS_PILL_SIZE_CLASS_NAMES = {
  dock: "h-12",
  chip: "h-6 rounded-full px-2.5 text-xs",
} as const;

export type CanvasPillSize = keyof typeof CANVAS_PILL_SIZE_CLASS_NAMES;

export function CanvasPill({
  size = "dock",
  className,
  ...props
}: ComponentProps<"div"> & { size?: CanvasPillSize }) {
  return (
    <div
      className={cn(
        "flex items-center whitespace-nowrap",
        CANVAS_PILL_SURFACE_CLASS_NAME,
        CANVAS_PILL_SIZE_CLASS_NAMES[size],
        className,
      )}
      data-canvas-pill={size}
      {...props}
    />
  );
}

/*
  The class string for a button that IS a pill (the settings gear, the
  draft arrows): a dock-height square on the shared surface.
*/
export const CANVAS_PILL_ICON_BUTTON_CLASS_NAME = cn(
  CANVAS_PILL_SURFACE_CLASS_NAME,
  "size-12 text-muted-foreground hover:bg-muted hover:text-foreground [&_svg:not([class*='size-'])]:size-4",
);

/*
  The 32px leading tile of a dock pill (brand logo, status dot).
*/
export function CanvasPillTile({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span
      className={cn(
        "flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border",
        className,
      )}
      aria-hidden
    >
      {children}
    </span>
  );
}

/*
  Title over detail, in that order for every pill ("Patagonia" over "Demo
  brand", "Save your work" over its caption), and never wrapping: a fixed
  48px pill cannot hold a second line of either.
*/
export function CanvasPillText({
  title,
  detail,
  className,
}: {
  title: ReactNode;
  detail?: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("flex min-w-0 flex-col text-left leading-tight whitespace-nowrap", className)}>
      <span className="text-sm font-medium text-foreground">{title}</span>
      {detail !== undefined ? (
        <span className="text-xs text-muted-foreground">{detail}</span>
      ) : null}
    </span>
  );
}
