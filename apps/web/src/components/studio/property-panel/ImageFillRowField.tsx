"use client";

import { Switch } from "@/components/ui/switch";

/*
  "Fill column height" in the image panel, shown only for an image in a
  column of a multi-column row (see ../image-fill-row). On, the image spans
  its column's full width and full height: it crops its sides (around the
  focal point) so it is exactly as tall as the tallest column, with no white
  band under it. The canvas measures the row when it is switched on, so the
  new crop shows straight away, and keeps measuring as the copy changes.

  This IS the "crop to the column's height" control the owner asked for:
  there is no separate button, because a one-off crop would go stale the
  next time the copy beside the image changed, while this keeps matching.
*/
export interface ImageFillRowFieldProps {
  isFillingRow: boolean;
  /*
    A circle or arch shape keeps its own proportion, so the fill is not
    applied while it is set.
  */
  isOverriddenByShape?: boolean;
  onCommit: (isFillingRow: boolean) => void;
}

export function ImageFillRowField({ isFillingRow, isOverriddenByShape = false, onCommit }: ImageFillRowFieldProps) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3" data-slot="panel-field">
      <span className="flex flex-col gap-0.5">
        <span className="text-xs font-medium text-foreground">Fill column height</span>
        <span className="text-xs text-muted-foreground">
          {isOverriddenByShape
            ? "Not applied while the image has a circle or arch shape: the shape keeps its own proportion."
            : "Crops the sides so the image runs the full height of the tallest column."}
        </span>
      </span>
      <Switch checked={isFillingRow} onCheckedChange={(checked) => onCommit(checked)} aria-label="Fill column height" />
    </label>
  );
}
