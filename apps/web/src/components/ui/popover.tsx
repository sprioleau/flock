"use client"

import * as React from "react"
import { Popover as PopoverPrimitive } from "@base-ui/react/popover"

import { cn } from "@/lib/utils"

/*
  Base UI popover wrapped in app chrome (same pattern as dialog.tsx):
  semantic popover tokens, subtle ring, zoom/fade animation. Content is
  portalled and positioned relative to the trigger.
*/

function Popover({ ...props }: PopoverPrimitive.Root.Props) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({ ...props }: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  children,
  sideOffset = 6,
  align = "start",
  side = "bottom",
  anchor,
  collisionAvoidance,
  collisionBoundary,
  collisionPadding,
  positionerClassName,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<
    PopoverPrimitive.Positioner.Props,
    "collisionAvoidance" | "collisionBoundary" | "collisionPadding"
  > & {
  /*
    Classes for the positioning layer, e.g. a lower z-index for popovers that
    belong to the canvas and must stay under dialogs.
  */
  positionerClassName?: string
  /*
    Position against this element instead of the trigger, e.g. a whole
    control group whose left edge the popup should line up with.
  */
  anchor?: PopoverPrimitive.Positioner.Props["anchor"]
  sideOffset?: PopoverPrimitive.Positioner.Props["sideOffset"]
  align?: "start" | "center" | "end"
  side?: "top" | "bottom" | "left" | "right"
}) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        anchor={anchor}
        sideOffset={sideOffset}
        align={align}
        side={side}
        collisionAvoidance={collisionAvoidance}
        collisionBoundary={collisionBoundary}
        collisionPadding={collisionPadding}
        className={cn("z-50", positionerClassName)}
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          className={cn(
            "rounded-xl bg-popover p-3 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none duration-100 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className
          )}
          {...props}
        >
          {children}
        </PopoverPrimitive.Popup>
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  )
}

export { Popover, PopoverTrigger, PopoverContent }
