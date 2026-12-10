"use client";

import { Switch } from "@/components/ui/switch";

/*
  "Fill row height" in the image panel, shown only for an image in a column
  of a multi-column row (see ../image-fill-row). On, the image spans its
  column and crops its sides so it is exactly as tall as the tallest
  neighbouring column; the canvas measures the row and stores the ratio.
*/
export interface ImageFillRowFieldProps {
  isFillingRow: boolean;
  onCommit: (isFillingRow: boolean) => void;
}

export function ImageFillRowField({ isFillingRow, onCommit }: ImageFillRowFieldProps) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3" data-slot="panel-field">
      <span className="flex flex-col gap-0.5">
        <span className="text-xs font-medium text-foreground">Fill row height</span>
        <span className="text-xs text-muted-foreground">Crop the sides to match the tallest column.</span>
      </span>
      <Switch checked={isFillingRow} onCheckedChange={(checked) => onCommit(checked)} aria-label="Fill row height" />
    </label>
  );
}
