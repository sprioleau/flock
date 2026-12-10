"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/*
  One tab in an underlined tab bar: the editor rail's Blocks and Properties,
  the chat panel's Chat and Layers and the Asset Library's kinds. Put tabs in
  a role="tablist" row that draws the shared baseline (border-b) and lets the
  tabs stretch to its height; the selected tab's 2px primary underline sits
  on that baseline. `trailing` sits after the label (the Agents panel's
  pending count).
*/
export function UnderlineTab({
  label,
  isActive,
  isReachable = true,
  onSelect,
  className,
  testId,
  trailing,
}: {
  label: string;
  trailing?: ReactNode;
  isActive: boolean;
  /*
    False while the tab bar is hidden: hidden tabs leave the tab order.
  */
  isReachable?: boolean;
  onSelect: () => void;
  className?: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      tabIndex={isReachable ? 0 : -1}
      onClick={onSelect}
      className={cn(
        "flex-1 cursor-pointer whitespace-nowrap rounded-t-md border-b-2 px-3 text-sm font-medium transition-colors",
        isActive
          ? "border-primary text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground",
        className,
      )}
      data-testid={testId}
    >
      {trailing === undefined ? (
        label
      ) : (
        <span className="inline-flex items-center justify-center gap-1.5">
          {label}
          {trailing}
        </span>
      )}
    </button>
  );
}
