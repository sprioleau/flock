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
}: {
  label: string;
  children: ReactNode;
  /*
    For the wrapper, when the button it holds needs placing (absolute
    positioning and the like).
  */
  className?: string;
  side?: "bottom" | "inline-end" | "inline-start" | "left" | "right" | "top";
}) {
  return (
    <TooltipProvider delay={250}>
      <Tooltip>
        <TooltipTrigger render={<span className={cn("inline-flex", className)} />}>{children}</TooltipTrigger>
        <TooltipContent side={side}>{label}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
