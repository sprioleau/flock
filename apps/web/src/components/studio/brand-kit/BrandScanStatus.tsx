"use client";

import { useState } from "react";
import { CheckIcon, CircleAlert, Loader2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineError } from "@/components/ui/async-state";
import { useEditorStore } from "@/lib/editor-store";
import { cn } from "@/lib/utils";
import { requestCuratedLooks } from "./brand-onboarding-gate";
import { BRAND_SCAN_FAILED_MESSAGE, generateBrandKitFromUrl } from "./brand-kit-generate-client";
import { describeBrandScanSteps, type BrandScanStatus } from "./brand-scan-steps";

/*
  The brand scan's progress list and its failure block (scan-failure audit
  item). The chat's brand kit card renders these so a failed scan marks the
  step that failed, says so in plain words and offers a way forward.
*/
export function BrandScanSteps({
  status,
  currentIndex,
}: {
  status: BrandScanStatus;
  currentIndex: number;
}) {
  const steps = describeBrandScanSteps({ status, currentIndex });
  return (
    <ol className="flex flex-col gap-1.5" aria-label="Brand kit scan progress">
      {steps.map((step) => (
        <li key={step.id} className="flex items-center gap-2 text-xs text-muted-foreground">
          {step.state === "done" ? (
            <CheckIcon aria-hidden="true" className="size-3.5 text-success" />
          ) : step.state === "current" ? (
            <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin text-primary" />
          ) : step.state === "failed" ? (
            <CircleAlert aria-hidden="true" className="size-3.5 text-destructive" />
          ) : (
            <span aria-hidden="true" className="mx-1 size-1.5 rounded-full bg-border" />
          )}
          <span
            className={cn(
              (step.state === "current" || step.state === "failed") && "text-foreground",
            )}
          >
            {step.label}
            {step.state === "failed" ? <span className="sr-only"> (stopped here)</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/*
  What a failed scan says and offers. The server's reason is logged by the
  caller (describeBrandScanFailure), never shown here.
*/
export function BrandScanFailure({ sourceUrl }: { sourceUrl: string }) {
  const sessionId = useEditorStore((state) => state.authorId);
  const [isRetrying, setIsRetrying] = useState(false);

  async function retry(): Promise<void> {
    if (sessionId === null || isRetrying) {
      return;
    }
    setIsRetrying(true);
    const result = await generateBrandKitFromUrl({ url: sourceUrl, sessionId });
    if (!result.isOk) {
      console.warn("[brand-kit] retry failed:", result.message);
    }
    setIsRetrying(false);
  }

  return (
    <InlineError className="mt-3">
      <p>{BRAND_SCAN_FAILED_MESSAGE}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isRetrying || sessionId === null}
          onClick={() => void retry()}
        >
          {isRetrying ? <Loader2Icon className="animate-spin" /> : null}
          Try again
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => requestCuratedLooks()}>
          Pick a curated look
        </Button>
      </div>
    </InlineError>
  );
}
