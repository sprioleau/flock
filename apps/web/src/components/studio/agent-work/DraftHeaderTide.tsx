"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { useIsAgentWorkingOnDraft } from "./agent-work-store";
import { DotTide } from "./DotTide";

/*
  Matches the opacity transition below.
*/
const FADE_MS = 300;

/*
  The dot tide in a draft's header while the agent works on that draft. It
  takes only the free space between the name and the controls, and stays
  mounted through its fade out, which also hides the short gap between two
  rounds of one turn.
*/
export function DraftHeaderTide({ documentId }: { documentId: string }) {
  const isWorking = useIsAgentWorkingOnDraft(documentId);
  const [isMounted, setIsMounted] = useState(false);
  if (isWorking && !isMounted) {
    setIsMounted(true);
  }
  useEffect(() => {
    if (isWorking || !isMounted) {
      return;
    }
    const timer = setTimeout(() => setIsMounted(false), FADE_MS);
    return () => clearTimeout(timer);
  }, [isWorking, isMounted]);

  if (!isMounted && !isWorking) {
    return null;
  }
  return (
    <div
      className={cn(
        "ml-2 h-5 min-w-0 flex-1 transition-opacity duration-300 starting:opacity-0",
        isWorking ? "opacity-100" : "opacity-0",
      )}
      data-testid="draft-header-tide"
    >
      <DotTide variant="strip" className="size-full" />
    </div>
  );
}
