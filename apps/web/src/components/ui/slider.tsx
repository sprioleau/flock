"use client"

import * as React from "react"
import { Slider as SliderPrimitive } from "@base-ui/react/slider"

import { cn } from "@/lib/utils"

function Slider({
  className,
  "aria-label": ariaLabel,
  "aria-valuetext": ariaValueText,
  ...props
}: SliderPrimitive.Root.Props) {
  return (
    <SliderPrimitive.Root data-slot="slider" className={cn("w-full", className)} {...props}>
      <SliderPrimitive.Control
        data-slot="slider-control"
        className="flex w-full touch-none items-center py-2 select-none data-[disabled]:opacity-50"
      >
        <SliderPrimitive.Track
          data-slot="slider-track"
          className="relative h-1.5 w-full grow rounded-full bg-muted shadow-[inset_0_0_0_1px_var(--border)]"
        >
          <SliderPrimitive.Indicator
            data-slot="slider-indicator"
            className="absolute h-full rounded-full bg-primary"
          />
          <SliderPrimitive.Thumb
            data-slot="slider-thumb"
            // The focusable control is the thumb's input, so it carries the name and the readout.
            getAriaLabel={ariaLabel ? () => ariaLabel : null}
            getAriaValueText={ariaValueText ? () => ariaValueText : null}
            className={cn(
              /*
                A white knob with a primary rim: solid, no glow. Hover grows
                it slightly; keyboard focus is the studio's solid 2px ring
                with a 2px gap, like the library cards.
              */
              "block size-4 shrink-0 rounded-full border-2 border-primary bg-white shadow-sm",
              "transition-transform outline-none hover:scale-110 active:scale-110",
              "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background",
              "data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
            )}
          />
        </SliderPrimitive.Track>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}

export { Slider }
