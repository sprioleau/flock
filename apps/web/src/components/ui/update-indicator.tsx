"use client";

import * as React from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";

import { cn } from "@/lib/utils";

/*
  UpdateIndicator — the app's one way to say "something newer is available
  here" without shouting it.

  A small dot, progressively disclosed: the dot is the whole resting UI; hover
  it (its hit area is larger than the dot, so getting close is enough), focus
  it with the keyboard or click it, and a popover opens with the details and
  the actions. Modelled on how design tools flag component updates: a quiet
  mark on the thing that changed, never a banner and never a modal nobody
  asked for.

  Generic on purpose. It knows nothing about brands: callers supply the label
  (the dot's accessible name, since the dot itself is only color) and the
  popover body, built from UpdateIndicatorTitle / Description / Actions so
  every update prompt in the app reads the same.

  Placement:
  - "inline": sits in a row of text, e.g. after a draft's name.
  - "corner": a notification badge pinned to the top-right corner of a
    control. The caller's wrapper must be `relative`. A ring in the surface
    colour separates the dot from the control's border.
*/

type UpdateIndicatorPlacement = "inline" | "corner";

/*
  Hover intent: long enough that sweeping the pointer across a header does not
  flash popovers open, short enough to feel like the dot answered.
*/
const HOVER_OPEN_DELAY_MS = 150;
const HOVER_CLOSE_DELAY_MS = 200;

function UpdateIndicator({
  label,
  placement = "inline",
  open,
  onOpenChange,
  side = "bottom",
  align = "start",
  className,
  popoverClassName,
  children,
  "data-testid": testId,
}: {
  /*
    Accessible name of the dot and its hover title: one sentence saying what
    is available, e.g. "Brand update available".
  */
  label: string;
  placement?: UpdateIndicatorPlacement;
  open?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  className?: string;
  popoverClassName?: string;
  children: React.ReactNode;
  "data-testid"?: string;
}) {
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Trigger
        openOnHover
        delay={HOVER_OPEN_DELAY_MS}
        closeDelay={HOVER_CLOSE_DELAY_MS}
        aria-label={label}
        data-slot="update-indicator"
        data-placement={placement}
        data-testid={testId}
        className={cn(
          /*
            The button is a 20px hit target; the visible dot is drawn by
            ::after in its centre, so "getting close" to the dot is enough.
          */
          "group/update relative grid size-5 shrink-0 cursor-pointer place-items-center rounded-full outline-none",
          "focus-visible:ring-2 focus-visible:ring-ring/50",
          "after:size-2 after:rounded-full after:bg-info after:transition-transform after:duration-150",
          "hover:after:scale-125 data-popup-open:after:scale-125",
          placement === "corner" &&
            "absolute -top-2 -right-2 z-10 after:ring-2 after:ring-background",
          className,
        )}
      />
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="z-50"
        >
          <PopoverPrimitive.Popup
            data-slot="update-indicator-popover"
            className={cn(
              "flex w-80 flex-col gap-3 rounded-xl bg-popover p-3 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none duration-100",
              "data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
              popoverClassName,
            )}
          >
            {children}
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

/*
  The heading row: the same dot as the trigger, so the popover visibly
  belongs to it, then the title.
*/
function UpdateIndicatorTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 font-medium text-foreground">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-info" />
      {children}
    </div>
  );
}

function UpdateIndicatorDescription({ children }: { children: React.ReactNode }) {
  return <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>;
}

function UpdateIndicatorActions({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-1.5">{children}</div>;
}

export {
  UpdateIndicator,
  UpdateIndicatorTitle,
  UpdateIndicatorDescription,
  UpdateIndicatorActions,
};
export type { UpdateIndicatorPlacement };
