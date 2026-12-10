"use client";

import { useId, useRef } from "react";
import type { ImageFocalPoint } from "@flock/email-sdk";
import { cn } from "@/lib/utils";
import {
  CENTRE_CELL_INDEX,
  FOCAL_POINT_CELLS,
  getNearestFocalCellIndex,
  moveFocalCell,
} from "./image-focal-point";

/*
  "Crop position" in the image panel, shown only while the image is
  cropped (an aspect, a shape that needs a proportion, or fill row). A
  3x3 alignment grid laid over a thumbnail of the whole image: each cell
  keeps that part of the photo in the crop. Auto (no focal point) is the
  renderer's default, centred across and biased to the upper third, which
  keeps heads in a portrait.

  The grid is one radio group with a single tab stop; the arrow keys move
  between cells and choose as they go, like any radio group.
*/
export interface ImageFocalPointFieldProps {
  src: string;
  value: ImageFocalPoint | undefined;
  helpText?: string;
  onCommit: (value: ImageFocalPoint | undefined) => void;
}

export function ImageFocalPointField({ src, value, helpText, onCommit }: ImageFocalPointFieldProps) {
  const selectedIndex = getNearestFocalCellIndex(value);
  const focusIndex = selectedIndex ?? CENTRE_CELL_INDEX;
  const cellRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const isAuto = value === undefined;
  const labelId = useId();

  function chooseCell(index: number) {
    const cell = FOCAL_POINT_CELLS[index];
    if (cell !== undefined) {
      onCommit(cell.point);
    }
  }

  return (
    <div className="space-y-1.5" data-slot="panel-field">
      <div className="flex items-center justify-between">
        <p id={labelId} title={helpText} className="text-xs font-medium text-muted-foreground">
          Crop position
        </p>
        <button
          type="button"
          aria-pressed={isAuto}
          title="Keep the middle across and the upper third down, where faces usually are"
          onClick={() => onCommit(undefined)}
          className={cn(
            "rounded-md border px-2 py-0.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
            isAuto ? "border-primary bg-primary/10 font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          Auto
        </button>
      </div>
      {/*
        The whole image, uncropped, so each cell sits over the part of the
        photo it keeps. The grid is sized to the image itself (a portrait
        shows narrower, centred), never to the panel's width.
      */}
      <div className="flex justify-center overflow-hidden rounded-md border bg-muted">
        <div className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" aria-hidden="true" className="block max-h-40 max-w-full" />
          <div
            role="radiogroup"
            aria-labelledby={labelId}
            className="absolute inset-0 grid grid-cols-3 grid-rows-3"
          >
            {FOCAL_POINT_CELLS.map((cell, index) => {
              const isChosen = index === selectedIndex;
              return (
                <button
                  key={cell.label}
                  ref={(element) => {
                    cellRefs.current[index] = element;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={isChosen}
                  aria-label={cell.label}
                  title={cell.label}
                  tabIndex={index === focusIndex ? 0 : -1}
                  onClick={() => chooseCell(index)}
                  onKeyDown={(event) => {
                    const nextIndex = moveFocalCell(index, event.key);
                    if (nextIndex === null) {
                      return;
                    }
                    event.preventDefault();
                    cellRefs.current[nextIndex]?.focus();
                    chooseCell(nextIndex);
                  }}
                  className="group flex items-center justify-center outline-none hover:bg-background/20 focus-visible:bg-background/25 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "block rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35)] transition-all",
                      isChosen ? "size-3.5 bg-primary" : "size-2 bg-white/50 group-hover:bg-white/90",
                    )}
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
