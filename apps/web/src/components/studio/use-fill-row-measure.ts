"use client";

import { useEffect, useState } from "react";
import type { ImageBlock } from "@flock/email-sdk";
import { useEditorStore } from "@/lib/editor-store";
import { getIsFillRatioStale, resolveFillRowRatio } from "./image-fill-row";

/*
  Canvas half of "Fill column height" (see ./image-fill-row for the model).

  The canvas measures the row in its own DOM: the image's column against
  every other column of the same row, each as its content's height plus
  the cell's vertical padding (a table cell itself always stretches to the
  row, so the cell's own height says nothing). Layout pixels (offset
  sizes) are used throughout, so the canvas zoom does not matter.

  WHAT IS SHOWN vs WHAT IS STORED. The canvas always shows the live
  measurement, so the row never shows dead space while someone types. The
  document is written only:
    - once when the image mounts with a missing or stale ratio (an agent
      turned fill row on, or edited the row while no editor was open), and
    - when a neighbouring column changes height, a beat after it settles.
  Never because the stored ratio changed: undoing a ratio write must not
  write it straight back, or undo would be stuck on that step.
*/

const PERSIST_DELAY_MS = 600;

interface FillRowMeasurement {
  ratio: number;
  /*
    The neighbouring columns' heights, so a change in them can be told
    apart from the image's own resizing.
  */
  siblingKey: string;
}

function getColumnHeight(columnShell: HTMLElement): number {
  const cell = columnShell.closest("td");
  if (cell === null) {
    return columnShell.offsetHeight;
  }
  const style = getComputedStyle(cell);
  return columnShell.offsetHeight + (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
}

/*
  The width a filling image spans: its block's cell, less the block's own
  padding. Measured this way rather than from the image itself, so the
  toggle can measure an image still at its natural width before it fills.
*/
function getFillWidth(image: HTMLImageElement): number {
  const cell = image.closest("td");
  if (cell === null) {
    return image.offsetWidth;
  }
  const style = getComputedStyle(cell);
  return cell.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0);
}

function getRowColumns(imageElement: HTMLElement): { own: HTMLElement; siblings: HTMLElement[] } | null {
  const own = imageElement.closest<HTMLElement>('[data-block-type="column"]');
  const row = own?.closest<HTMLElement>('[data-block-type="row"]') ?? null;
  if (own === null || row === null) {
    return null;
  }
  const siblings = [...row.querySelectorAll<HTMLElement>('[data-block-type="column"]')].filter(
    (column) => column !== own && column.closest('[data-block-type="row"]') === row,
  );
  return { own, siblings };
}

/*
  Measure the fill ratio for the image rendered inside `container`, or
  null when it is not in a row with neighbours or has not loaded yet.
*/
export function measureFillRow(container: HTMLElement, { reclaimedHeight = 0 }: { reclaimedHeight?: number } = {}): FillRowMeasurement | null {
  const image = container.querySelector("img");
  const columns = getRowColumns(container);
  if (image === null || columns === null || columns.siblings.length === 0) {
    return null;
  }
  const siblingHeights = columns.siblings.map((column) => getColumnHeight(column));
  const ratio = resolveFillRowRatio({
    imageWidth: getFillWidth(image),
    imageHeight: image.offsetHeight + reclaimedHeight,
    ownColumnHeight: getColumnHeight(columns.own),
    tallestSiblingHeight: Math.max(...siblingHeights),
  });
  return ratio === null ? null : { ratio, siblingKey: siblingHeights.map((height) => Math.round(height)).join(",") };
}

/*
  The panel toggle measures at the moment it is switched on, so turning
  fill row on is one edit (and one undo step) with its ratio already set,
  and the canvas shows the new crop on the very next paint.
  `reclaimedHeight` is the space below the image that filling gives back
  (a filling image drops the leaf's default bottom padding), measured
  before the switch, so the image is cut for the taller box it will fill.
*/
export function measureFillRowForBlock(blockId: string, { reclaimedHeight = 0 }: { reclaimedHeight?: number } = {}): number | null {
  const shell = document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(blockId)}"]`);
  return shell === null ? null : (measureFillRow(shell, { reclaimedHeight })?.ratio ?? null);
}

/*
  The ratio the canvas should show right now (undefined until measured or
  when the image does not fill its row), persisting it as described above.
*/
export function useFillRowMeasure(block: ImageBlock, container: HTMLElement | null): number | undefined {
  const dispatch = useEditorStore((state) => state.dispatch);
  const isFillingRow = block.properties.fillRow !== undefined;
  const [liveRatio, setLiveRatio] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!isFillingRow || container === null) {
      return;
    }
    let lastSiblingKey: string | null = null;
    let persistTimer: ReturnType<typeof setTimeout> | undefined;
    let animationFrame = 0;

    function persist(ratio: number) {
      const stored = useEditorStore.getState().doc[block.id];
      if (stored?.type !== "image" || stored.properties.fillRow === undefined) {
        return;
      }
      if (!getIsFillRatioStale(stored.properties.fillRow.ratio, ratio)) {
        return;
      }
      dispatch({
        name: "updateBlockProperties",
        blockId: block.id,
        properties: { fillRow: { ...stored.properties.fillRow, ratio: Math.round(ratio * 10_000) / 10_000 } },
      });
    }

    function measure() {
      if (container === null) {
        return;
      }
      const measurement = measureFillRow(container);
      if (measurement === null) {
        return;
      }
      setLiveRatio((current) =>
        current !== undefined && !getIsFillRatioStale(current, measurement.ratio) ? current : measurement.ratio,
      );
      const isFirstMeasurement = lastSiblingKey === null;
      const hasSiblingsChanged = !isFirstMeasurement && measurement.siblingKey !== lastSiblingKey;
      lastSiblingKey = measurement.siblingKey;
      if (isFirstMeasurement || hasSiblingsChanged) {
        clearTimeout(persistTimer);
        persistTimer = setTimeout(() => {
          /*
            Re-measure when the timer fires: the live ratio may have moved
            the image since, and the stored value is compared again then.
          */
          const settled = measureFillRow(container);
          if (settled !== null) {
            persist(settled.ratio);
          }
        }, PERSIST_DELAY_MS);
      }
    }

    function scheduleMeasure() {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(measure);
    }

    const columns = getRowColumns(container);
    const observer = new ResizeObserver(scheduleMeasure);
    if (columns !== null) {
      for (const column of [columns.own, ...columns.siblings]) {
        observer.observe(column);
      }
    }
    const image = container.querySelector("img");
    image?.addEventListener("load", scheduleMeasure);
    scheduleMeasure();
    return () => {
      observer.disconnect();
      image?.removeEventListener("load", scheduleMeasure);
      cancelAnimationFrame(animationFrame);
      clearTimeout(persistTimer);
    };
  }, [block.id, block.properties.src, container, dispatch, isFillingRow]);

  return isFillingRow ? liveRatio : undefined;
}

/*
  The loaded image's own width over height, so the CSS crop on the canvas
  can sit on exactly the window the proxy will cut.
*/
export function useImageRatio(container: HTMLElement | null, src: string): number | undefined {
  const [ratio, setRatio] = useState<{ src: string; value: number } | undefined>(undefined);
  useEffect(() => {
    const image = container?.querySelector("img");
    if (image === null || image === undefined) {
      return;
    }
    function read() {
      if (image !== null && image !== undefined && image.naturalWidth > 0 && image.naturalHeight > 0) {
        setRatio({ src, value: image.naturalWidth / image.naturalHeight });
      }
    }
    read();
    image.addEventListener("load", read);
    return () => image.removeEventListener("load", read);
  }, [container, src]);
  return ratio?.src === src ? ratio.value : undefined;
}
