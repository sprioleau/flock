import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { RenameStatus } from "./optimistic-rename";

/*
  The small checkmark beside a name once its rename has been saved. It pops
  in, holds and fades out (rename-saved in globals.css); with reduced motion
  it simply shows and then goes. Screen readers hear "Name saved".
*/
export function RenameSavedCheck({ status, className }: { status: RenameStatus; className?: string }) {
  if (status !== "saved") {
    return null;
  }
  return (
    <span role="status" className={cn("inline-flex shrink-0 items-center", className)} data-testid="rename-saved">
      <CheckIcon
        aria-hidden
        className="size-3.5 text-success animate-[rename-saved_2s_ease-out_forwards] motion-reduce:animate-none"
        strokeWidth={2.5}
      />
      <span className="sr-only">Name saved</span>
    </span>
  );
}
