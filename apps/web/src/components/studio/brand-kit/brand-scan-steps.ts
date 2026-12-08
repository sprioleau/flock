/*
  The brand scan's progress steps, as words and states (scan-failure audit
  item). React-free so the rules are unit-testable in node.

  Two rules the old list broke:
  - a failed scan MARKS the step that failed. A job that fails before its
    first step (index -1) still fails on step one, not on no step at all, so
    four neutral dots never read as "done" above an error;
  - steps that have not finished are in the present tense. Only completed
    steps say what happened.
*/

export type BrandScanStatus = "queued" | "running" | "succeeded" | "failed";

export type BrandScanStepState = "done" | "current" | "failed" | "pending";

interface BrandScanStepCopy {
  id: string;
  pendingLabel: string;
  doneLabel: string;
}

export const BRAND_SCAN_STEPS: readonly BrandScanStepCopy[] = [
  { id: "reading-site", pendingLabel: "Open the website", doneLabel: "Opened the website" },
  {
    id: "finding-identity",
    pendingLabel: "Find the visual identity",
    doneLabel: "Found the visual identity",
  },
  {
    id: "building-kit",
    pendingLabel: "Build colors, fonts and imagery",
    doneLabel: "Built colors, fonts and imagery",
  },
  { id: "saving-kit", pendingLabel: "Save the brand kit", doneLabel: "Saved the brand kit" },
];

export interface BrandScanStepView {
  id: string;
  label: string;
  state: BrandScanStepState;
}

export function describeBrandScanSteps({
  status,
  currentIndex,
}: {
  status: BrandScanStatus;
  currentIndex: number;
}): BrandScanStepView[] {
  const lastIndex = BRAND_SCAN_STEPS.length - 1;
  const failedIndex =
    status === "failed" ? Math.min(Math.max(currentIndex, 0), lastIndex) : null;
  return BRAND_SCAN_STEPS.map((step, index) => {
    let state: BrandScanStepState = "pending";
    if (status === "succeeded" || index < currentIndex) {
      state = "done";
    }
    if (failedIndex !== null) {
      state = index < failedIndex ? "done" : index === failedIndex ? "failed" : "pending";
    } else if (status === "running" && index === currentIndex) {
      state = "current";
    }
    return {
      id: step.id,
      label: state === "done" ? step.doneLabel : step.pendingLabel,
      state,
    };
  });
}

/*
  The line under the card title, kept in step with the job's status.
*/
export function getBrandScanSubtitle(status: BrandScanStatus): string {
  if (status === "succeeded") {
    return "Finished brand setup · ready to use";
  }
  if (status === "failed") {
    return "Scan stopped";
  }
  return "Building in the background";
}
