"use client";

import type { ReactNode } from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";
import { cn } from "@/lib/utils";

export function IconButtonTooltip({
  label,
  children,
  side = "top",
  className,
  delay = 250,
}: {
  label: string;
  /*
    Milliseconds of hover before it shows. Canvas tools use a shorter one
    since their buttons have no text of their own.
  */
  delay?: number;
  children: ReactNode;
  /*
    For the wrapper, when the button it holds needs placing (absolute
    positioning and the like).
  */
  className?: string;
  side?: "bottom" | "inline-end" | "inline-start" | "left" | "right" | "top";
}) {
  return (
    <TooltipProvider delay={delay}>
      <Tooltip>
        <TooltipTrigger render={<span className={cn("inline-flex", className)} />}>{children}</TooltipTrigger>
        <TooltipContent side={side}>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
