"use client";

import type { ReactElement, ReactNode, RefObject } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MagicLinkForm, type MagicLinkFormProps } from "./MagicLinkForm";

export type AccountPopoverProps = {
  /*
    The element that opens the popover and what goes inside it. Leave it out
    to open the popover from somewhere else (a menu item) with `open`.
  */
  trigger?: { render: ReactElement; children: ReactNode };
  open?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
  /*
    Line the popover up with this element instead of the trigger.
  */
  anchor?: RefObject<HTMLElement | null>;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  form: MagicLinkFormProps;
};

/*
  The one shell around "Save your work": a Popover (never a form inside a
  menu) with the same width and padding wherever it opens from.
*/
export function AccountPopover({
  trigger,
  open,
  onOpenChange,
  anchor,
  side = "top",
  align = "start",
  sideOffset = 8,
  form,
}: AccountPopoverProps) {
  return (
    <Popover open={open} onOpenChange={(isOpen) => onOpenChange?.(isOpen)}>
      {trigger === undefined ? null : (
        <PopoverTrigger render={trigger.render}>{trigger.children}</PopoverTrigger>
      )}
      <PopoverContent
        anchor={anchor}
        side={side}
        align={align}
        sideOffset={sideOffset}
        className="w-80 p-4 shadow-lg"
      >
        <MagicLinkForm {...form} />
      </PopoverContent>
    </Popover>
  );
}
