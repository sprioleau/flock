"use client";

import type { Id } from "@convex/_generated/dataModel";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EmailDocument } from "@flock/email-sdk";
import {
  centerCropOffsetY,
  clampCropOffsetY,
  dragCropOffsetY,
  getCropBoxHeight,
  getMaxCropOffsetY,
  snapToNearestDraft,
  stepCropDraftIndex,
  stepCropOffsetY,
} from "@/lib/canvas-thumbnail-crop";
import { EMAIL_CARD_THUMBNAIL_ASPECT } from "@/lib/email-card-thumbnail";
import { cn } from "@/lib/utils";
import { ReadOnlyEmailPreview } from "../history/ReadOnlyEmailPreview";

/*
  Width each draft is drawn at in the picker. Smaller than the card on
  purpose so two or three drafts fit side by side; the crop is stored as a
  share of the draft's height, which does not depend on the width.
*/
const DRAFT_COLUMN_WIDTH_PX = 232;

export interface DraftCropDocument {
  documentId: Id<"documents">;
  name: string;
  doc: EmailDocument;
}

export interface DraftCropValue {
  documentId: Id<"documents">;
  offsetY: number;
}

/*
  Where one draft sits inside the row, measured from the row's own corner.
*/
interface DraftGeometry {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface CropDrag {
  pointerId: number;
  /*
    How far below the box's top edge the pointer grabbed it, so the box
    does not jump to put its edge under the pointer.
  */
  grabOffsetPx: number;
  /*
    How far right of the box's centre the pointer grabbed it.
  */
  grabCenterOffsetPx: number;
}

/*
  The email's drafts side by side with a frame at the card's shape over one
  of them. The frame is always the full width of a draft: drag it up or down
  to choose what the card shows, or sideways onto another draft, where it
  snaps into place (the space between drafts is never a valid picture).
  Clicking a spot on a draft moves the frame there. Arrow keys move it 5% up
  or down, and Left or Right switch drafts.
*/
export function DraftCropPicker({
  documents,
  value,
  onChange,
}: {
  documents: ReadonlyArray<DraftCropDocument>;
  value: DraftCropValue;
  onChange: (value: DraftCropValue) => void;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const draftRefs = useRef<Array<HTMLDivElement | null>>([]);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [geometry, setGeometry] = useState<DraftGeometry[]>([]);
  const [drag, setDrag] = useState<CropDrag | null>(null);

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (row === null) {
      return;
    }
    const rowRect = row.getBoundingClientRect();
    setGeometry(
      documents.map((_, index) => {
        const element = draftRefs.current[index];
        if (element === undefined || element === null) {
          return { left: 0, top: 0, width: 0, height: 0 };
        }
        const rect = element.getBoundingClientRect();
        return {
          left: rect.left - rowRect.left,
          top: rect.top - rowRect.top,
          width: rect.width,
          height: rect.height,
        };
      }),
    );
  }, [documents]);

  useLayoutEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (rowRef.current !== null) {
      observer.observe(rowRef.current);
    }
    for (const element of draftRefs.current) {
      if (element !== null) {
        observer.observe(element);
      }
    }
    return () => observer.disconnect();
  }, [measure]);

  const activeIndex = Math.max(
    0,
    documents.findIndex((document) => document.documentId === value.documentId),
  );
  const activeGeometry = geometry[activeIndex];
  const activeDocument = documents[activeIndex];

  function getMaxOffsetFor(index: number): number {
    const draft = geometry[index];
    if (draft === undefined) {
      return 0;
    }
    const boxHeight = getCropBoxHeight({ width: draft.width, aspect: EMAIL_CARD_THUMBNAIL_ASPECT });
    return getMaxCropOffsetY({ boxHeight, draftHeight: draft.height });
  }

  /*
    Shown clamped, so a stored crop from before the draft got shorter still
    frames real content.
  */
  const offsetY = clampCropOffsetY({
    offsetY: value.offsetY,
    maxOffsetY: getMaxOffsetFor(activeIndex),
  });

  function selectDraftAt(index: number, nextOffsetY: number): void {
    const document = documents[index];
    if (document === undefined) {
      return;
    }
    onChange({
      documentId: document.documentId,
      offsetY: clampCropOffsetY({ offsetY: nextOffsetY, maxOffsetY: getMaxOffsetFor(index) }),
    });
  }

  /*
    Keep the frame on screen as the keyboard moves it through a long draft or
    across to a draft scrolled out of view.
  */
  useEffect(() => {
    const box = boxRef.current;
    if (box !== null && box === document.activeElement) {
      box.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [activeIndex, offsetY]);

  function readRowPoint(event: React.PointerEvent): { x: number; y: number } | null {
    const row = rowRef.current;
    if (row === null) {
      return null;
    }
    const rowRect = row.getBoundingClientRect();
    return { x: event.clientX - rowRect.left, y: event.clientY - rowRect.top };
  }

  function handleDraftPointerDown(index: number, event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0) {
      return;
    }
    const draft = geometry[index];
    const point = readRowPoint(event);
    if (draft === undefined || point === null) {
      return;
    }
    const boxHeight = getCropBoxHeight({ width: draft.width, aspect: EMAIL_CARD_THUMBNAIL_ASPECT });
    selectDraftAt(
      index,
      centerCropOffsetY({
        pointerY: point.y - draft.top,
        boxHeight,
        draftHeight: draft.height,
        maxOffsetY: getMaxOffsetFor(index),
      }),
    );
    boxRef.current?.focus({ preventScroll: true });
  }

  function handleBoxPointerDown(event: React.PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || activeGeometry === undefined) {
      return;
    }
    const point = readRowPoint(event);
    if (point === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    setDrag({
      pointerId: event.pointerId,
      grabOffsetPx: point.y - (activeGeometry.top + offsetY * activeGeometry.height),
      grabCenterOffsetPx: point.x - (activeGeometry.left + activeGeometry.width / 2),
    });
  }

  function handleBoxPointerMove(event: React.PointerEvent<HTMLDivElement>): void {
    if (drag === null || drag.pointerId !== event.pointerId) {
      return;
    }
    const point = readRowPoint(event);
    if (point === null) {
      return;
    }
    /*
      Sideways movement picks the draft under the frame's centre, so the
      frame snaps from one draft to the next and never rests in the gap.
    */
    const index = snapToNearestDraft({ x: point.x - drag.grabCenterOffsetPx, columns: geometry });
    const draft = geometry[index];
    if (draft === undefined) {
      return;
    }
    selectDraftAt(
      index,
      dragCropOffsetY({
        startOffsetY: 0,
        deltaPx: point.y - draft.top - drag.grabOffsetPx,
        draftHeight: draft.height,
        maxOffsetY: getMaxOffsetFor(index),
      }),
    );
  }

  function endDrag(event: React.PointerEvent<HTMLDivElement>): void {
    if (drag !== null && drag.pointerId === event.pointerId) {
      setDrag(null);
    }
  }

  function handleBoxKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      selectDraftAt(
        activeIndex,
        stepCropOffsetY({
          offsetY,
          direction: event.key === "ArrowDown" ? "down" : "up",
          maxOffsetY: getMaxOffsetFor(activeIndex),
        }),
      );
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const index = stepCropDraftIndex({
        index: activeIndex,
        direction: event.key === "ArrowRight" ? "right" : "left",
        draftCount: documents.length,
      });
      selectDraftAt(index, offsetY);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      selectDraftAt(activeIndex, 0);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      selectDraftAt(activeIndex, getMaxOffsetFor(activeIndex));
    }
  }

  const boxHeight =
    activeGeometry === undefined
      ? 0
      : getCropBoxHeight({ width: activeGeometry.width, aspect: EMAIL_CARD_THUMBNAIL_ASPECT });
  const percentFromTop = Math.round(offsetY * 100);

  return (
    <div ref={rowRef} className="relative flex w-max items-start gap-10 p-6">
      {documents.map((document, index) => (
        <div
          key={document.documentId}
          className="flex shrink-0 flex-col gap-2"
          style={{ width: DRAFT_COLUMN_WIDTH_PX }}
        >
          <p
            className={cn(
              "truncate text-xs font-medium",
              index === activeIndex ? "text-foreground" : "text-muted-foreground",
            )}
            title={document.name}
          >
            {document.name}
          </p>
          {/*
            Same frameless preview the card draws, so the crop lines up with
            what the card will show.
          */}
          <div
            ref={(element) => {
              draftRefs.current[index] = element;
            }}
            className="cursor-pointer overflow-hidden rounded-sm shadow-sm [&_[data-testid=history-version-preview]]:rounded-none [&_[data-testid=history-version-preview]]:border-0"
            onPointerDown={(event) => handleDraftPointerDown(index, event)}
            data-testid="thumbnail-draft-preview"
          >
            <ReadOnlyEmailPreview doc={document.doc} />
          </div>
        </div>
      ))}

      {activeGeometry !== undefined && activeGeometry.width > 0 && activeDocument !== undefined ? (
        <div
          ref={boxRef}
          role="slider"
          tabIndex={0}
          aria-label="Thumbnail frame"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percentFromTop}
          aria-valuetext={`${activeDocument.name}, ${percentFromTop}% from the top`}
          className={cn(
            "absolute rounded-sm border-2 border-primary outline-none",
            "shadow-[0_0_0_9999px_rgb(0_0_0/0.32)] focus-visible:ring-4 focus-visible:ring-primary/40",
            drag === null ? "cursor-grab transition-[left] duration-150 ease-out" : "cursor-grabbing",
          )}
          style={{
            left: activeGeometry.left,
            top: activeGeometry.top + offsetY * activeGeometry.height,
            width: activeGeometry.width,
            height: boxHeight,
            touchAction: "none",
          }}
          onPointerDown={handleBoxPointerDown}
          onPointerMove={handleBoxPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={handleBoxKeyDown}
          data-testid="thumbnail-crop-frame"
        >
          <span className="pointer-events-none absolute top-1.5 left-1.5 rounded-sm bg-primary px-1.5 py-0.5 text-[11px] font-medium text-primary-foreground shadow-sm">
            Thumbnail
          </span>
        </div>
      ) : null}
    </div>
  );
}
