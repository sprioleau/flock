"use client";

import { useEffect, useState, type RefObject } from "react";

/*
  Docked sheets (History and Replay on the right, the op inspector along the
  bottom) are non-modal and portaled to the viewport, so they slide OVER the
  canvas instead of shrinking it. The dock asks where they landed and moves
  its pills into the part of the canvas that is still visible, so zoom and
  reset stay reachable while a sheet is open.
*/

export interface DockRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface DockInsets {
  leftPx: number;
  rightPx: number;
  bottomPx: number;
}

export const NO_DOCK_INSETS: DockInsets = { leftPx: 0, rightPx: 0, bottomPx: 0 };

/*
  Edge tolerance: a sheet "touches" an edge when it is within a pixel of it.
*/
const EDGE_TOLERANCE_PX = 1;

/*
  How much of each canvas edge open sheets cover. A sheet that spans the
  whole width and reaches the bottom is a bottom sheet; otherwise one that
  reaches the right edge covers the right side and one that reaches the left
  edge covers the left side. Sheets that miss the canvas change nothing.
*/
export function getDockSheetInsets({
  areaRect,
  sheetRects,
}: {
  areaRect: DockRect;
  sheetRects: DockRect[];
}): DockInsets {
  const insets = { ...NO_DOCK_INSETS };
  for (const sheet of sheetRects) {
    const isOverlapping =
      sheet.left < areaRect.right &&
      sheet.right > areaRect.left &&
      sheet.top < areaRect.bottom &&
      sheet.bottom > areaRect.top;
    if (!isOverlapping) {
      continue;
    }
    const isTouchingLeft = sheet.left <= areaRect.left + EDGE_TOLERANCE_PX;
    const isTouchingRight = sheet.right >= areaRect.right - EDGE_TOLERANCE_PX;
    const isTouchingBottom = sheet.bottom >= areaRect.bottom - EDGE_TOLERANCE_PX;
    if (isTouchingLeft && isTouchingRight) {
      if (isTouchingBottom && sheet.top > areaRect.top) {
        insets.bottomPx = Math.max(insets.bottomPx, areaRect.bottom - sheet.top);
      }
      continue;
    }
    if (isTouchingRight) {
      insets.rightPx = Math.max(insets.rightPx, areaRect.right - sheet.left);
    } else if (isTouchingLeft) {
      insets.leftPx = Math.max(insets.leftPx, sheet.right - areaRect.left);
    }
  }
  return insets;
}

function getIsSameInsets(first: DockInsets, second: DockInsets): boolean {
  return (
    first.leftPx === second.leftPx &&
    first.rightPx === second.rightPx &&
    first.bottomPx === second.bottomPx
  );
}

/*
  Live insets for the element behind `areaRef`. Modal sheets (the ones with
  a backdrop) are ignored: they cover the whole studio anyway, and moving the
  dock under a scrim would only make it jump.
*/
export function useDockSheetInsets(areaRef: RefObject<HTMLElement | null>): DockInsets {
  const [insets, setInsets] = useState<DockInsets>(NO_DOCK_INSETS);

  useEffect(() => {
    let frameId: number | null = null;

    function measure(): void {
      frameId = null;
      const area = areaRef.current;
      if (area === null) {
        return;
      }
      const hasModalSheet = document.querySelector("[data-slot='sheet-overlay']") !== null;
      const sheetRects = hasModalSheet
        ? []
        : Array.from(document.querySelectorAll("[data-slot='sheet-content']"))
            .filter(
              (sheet) =>
                !sheet.hasAttribute("data-ending-style") && !sheet.hasAttribute("data-closed"),
            )
            .map((sheet) => sheet.getBoundingClientRect());
      const next = getDockSheetInsets({ areaRect: area.getBoundingClientRect(), sheetRects });
      setInsets((current) => (getIsSameInsets(current, next) ? current : next));
    }

    function scheduleMeasure(): void {
      if (frameId === null) {
        frameId = requestAnimationFrame(measure);
      }
    }

    /*
      Sheets are portaled into <body>: their mount and unmount are child
      list changes, and their slide-in ends with an animation or transition
      event, which is when their final position is known.
    */
    const observer = new MutationObserver(scheduleMeasure);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("animationend", scheduleMeasure, true);
    document.addEventListener("transitionend", scheduleMeasure, true);
    window.addEventListener("resize", scheduleMeasure);
    scheduleMeasure();
    return () => {
      observer.disconnect();
      document.removeEventListener("animationend", scheduleMeasure, true);
      document.removeEventListener("transitionend", scheduleMeasure, true);
      window.removeEventListener("resize", scheduleMeasure);
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }
    };
  }, [areaRef]);

  return insets;
}
