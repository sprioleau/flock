"use client";

import type { TextBlock } from "@flock/email-sdk";
import { Button } from "@/components/ui/button";
import { HEADING_FIT_LINE_OPTIONS, planHeadingFit, type HeadingFitLines } from "./heading-fit";
import { useCommitText, useTextBlockMeasure } from "./usePanelDispatch";

/*
  "Fit heading" row in the text panel's Typography group. Shown only when the
  block holds a heading with text. Each button steps the heading's size down
  until it holds that many lines; a button the heading already satisfies is
  disabled and says so, and so is one the heading cannot reach even at the
  smallest display size. See heading-fit.ts for how the size is worked out.
*/
export function HeadingFitField({ block }: { block: TextBlock }) {
  const measure = useTextBlockMeasure(block);
  const commitText = useCommitText(block.id);
  const plans = HEADING_FIT_LINE_OPTIONS.map((maxLines) => ({
    maxLines,
    plan: planHeadingFit({ text: block.properties.text, measure, maxLines }),
  }));
  const summary = plans[0]?.plan;
  if (summary === undefined) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">
        Fit heading · {summary.currentFontSize}px, about {summary.currentLineCount}{" "}
        {summary.currentLineCount === 1 ? "line" : "lines"}
      </span>
      <div className="grid grid-cols-2 gap-2">
        {plans.map(({ maxLines, plan }) => {
          const nextText = plan?.nextText;
          return (
            <HeadingFitButton
              key={maxLines}
              maxLines={maxLines}
              fittedFontSize={plan?.fittedFontSize}
              isFitting={plan?.isFitting ?? false}
              onApply={nextText === undefined ? undefined : () => commitText(nextText)}
            />
          );
        })}
      </div>
    </div>
  );
}

function HeadingFitButton({
  maxLines,
  fittedFontSize,
  isFitting,
  onApply,
}: {
  maxLines: HeadingFitLines;
  fittedFontSize: number | undefined;
  isFitting: boolean;
  onApply: (() => void) | undefined;
}) {
  const label = onApply !== undefined ? `Fit to ${maxLines} lines` : isFitting ? `Fits in ${maxLines} lines` : `Too long for ${maxLines}`;
  const title =
    onApply !== undefined
      ? `Set the heading to ${fittedFontSize}px so it holds ${maxLines} lines`
      : isFitting
        ? `The heading already holds ${maxLines} lines at its size`
        : `The heading runs past ${maxLines} lines even at the smallest display size`;
  return (
    <Button type="button" variant="outline" size="sm" disabled={onApply === undefined} title={title} onClick={onApply}>
      {label}
    </Button>
  );
}
