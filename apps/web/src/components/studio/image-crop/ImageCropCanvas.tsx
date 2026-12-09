"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { ImageBlockView, type ImageBlock, type ResolvedImageStyles } from "@flock/email-sdk";
import { Loader2 } from "lucide-react";
import { useEditorStore } from "@/lib/editor-store";
import {
  CROP_HANDLES,
  moveCropRect,
  resizeCropRect,
  resolveCropRatio,
  type CropHandle,
  type CropRect,
} from "@/lib/image-crop/geometry";
import { useImageCropStore, type CropSession } from "@/lib/image-crop/image-crop-store";
import { cn } from "@/lib/utils";
import { useImageCropActions } from "./use-image-crop-actions";

/*
  The canvas side of crop mode. The block shows its FULL original image at
  the block's width, with the crop rectangle on top: inside it the image is
  at full brightness, outside it sits under a dark overlay. Eight handles
  resize it and dragging inside moves it.

  Modifiers, read live from every pointer move:
  - Shift: keep proportions (the preset's ratio is always kept)
  - Option/Alt: resize from the center
  - Cmd/Ctrl: move one side only, even from a corner

  Enter applies, Escape cancels, arrow keys nudge (Shift for 10px), and a
  double-click inside the crop applies. Selecting anything else applies too,
  the way crop tools in design apps commit when you click away.
*/

const HANDLE_CURSORS: Record<CropHandle, string> = {
  nw: "cursor-nwse-resize",
  se: "cursor-nwse-resize",
  ne: "cursor-nesw-resize",
  sw: "cursor-nesw-resize",
  n: "cursor-ns-resize",
  s: "cursor-ns-resize",
  e: "cursor-ew-resize",
  w: "cursor-ew-resize",
};

/*
  Handle centers as fractions of the crop box.
*/
const HANDLE_POSITIONS: Record<CropHandle, { left: string; top: string }> = {
  nw: { left: "0%", top: "0%" },
  n: { left: "50%", top: "0%" },
  ne: { left: "100%", top: "0%" },
  e: { left: "100%", top: "50%" },
  se: { left: "100%", top: "100%" },
  s: { left: "50%", top: "100%" },
  sw: { left: "0%", top: "100%" },
  w: { left: "0%", top: "50%" },
};

/*
  Smallest crop side, in screen pixels.
*/
const MIN_CROP_SCREEN_SIZE = 24;

interface DragState {
  mode: "move" | CropHandle;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startRect: CropRect;
  /*
    Image pixels per screen pixel.
  */
  scale: number;
  isSingleSideUsed: boolean;
}

interface ImageBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

function toPercent(value: number, total: number): string {
  return `${(value / total) * 100}%`;
}

export function ImageCropCanvas({
  block,
  resolvedStyles,
  session,
}: {
  block: ImageBlock;
  resolvedStyles: ResolvedImageStyles;
  session: CropSession;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [imageBox, setImageBox] = useState<ImageBox | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const updateSession = useImageCropStore((state) => state.updateSession);
  const { applyCrop, cancelCrop } = useImageCropActions(block);
  const selectedBlockId = useEditorStore((state) => state.selectedBlockId);
  const { image, rect } = session;

  /*
    The original, unshaped and unbordered, so every pixel that can be kept
    is visible. Its link is dropped so a click never navigates.
  */
  const originalBlock: ImageBlock = {
    ...block,
    properties: { ...block.properties, src: session.originalSrc, href: undefined },
  };
  const originalStyles: ResolvedImageStyles = { ...resolvedStyles, cornerRadiusCss: undefined, borderWidth: 0 };

  /*
    Where the <img> sits inside the block (padding and alignment come from
    the shared view), kept current as the image loads or the canvas resizes.
  */
  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    const imageElement = wrapper?.querySelector("img");
    if (wrapper === null || wrapper === undefined || imageElement === null || imageElement === undefined) {
      return;
    }
    function measure() {
      if (wrapper === null || imageElement === null || imageElement === undefined) {
        return;
      }
      const wrapperRect = wrapper.getBoundingClientRect();
      const imageRect = imageElement.getBoundingClientRect();
      /*
        The canvas may be zoomed with a CSS transform: measure in the
        wrapper's own (unscaled) pixels.
      */
      const zoom = wrapper.offsetWidth === 0 ? 1 : wrapperRect.width / wrapper.offsetWidth;
      if (imageRect.width === 0 || imageRect.height === 0) {
        setImageBox(null);
        return;
      }
      setImageBox({
        left: (imageRect.left - wrapperRect.left) / zoom,
        top: (imageRect.top - wrapperRect.top) / zoom,
        width: imageRect.width / zoom,
        height: imageRect.height / zoom,
      });
    }
    measure();
    imageElement.addEventListener("load", measure);
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    observer.observe(imageElement);
    return () => {
      imageElement.removeEventListener("load", measure);
      observer.disconnect();
    };
  }, [session.originalSrc]);

  /*
    Clicking away commits the crop.
  */
  useEffect(() => {
    if (selectedBlockId !== block.id) {
      void applyCrop();
    }
  }, [selectedBlockId, block.id, applyCrop]);

  const nudge = useCallback(
    (deltaX: number, deltaY: number) => {
      if (imageBox === null) {
        return;
      }
      const scale = image.width / imageBox.width;
      updateSession({
        rect: moveCropRect({ start: rect, deltaX: deltaX * scale, deltaY: deltaY * scale, image, isAxisLocked: false }),
      });
    },
    [image, imageBox, rect, updateSession],
  );

  /*
    Crop-mode keys win over the editor's own shortcuts (Enter walks the
    block tree, Escape deselects), so they are caught first and kept here.
  */
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const step = event.shiftKey ? 10 : 1;
      const arrowDeltas: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      const target = event.target as HTMLElement | null;
      const isTyping =
        target !== null && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if (isTyping) {
        return;
      }
      if (event.key === "Enter") {
        void applyCrop();
      } else if (event.key === "Escape") {
        cancelCrop();
      } else if (arrowDeltas[event.key] !== undefined) {
        const [deltaX, deltaY] = arrowDeltas[event.key] ?? [0, 0];
        nudge(deltaX, deltaY);
      } else {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [applyCrop, cancelCrop, nudge]);

  function beginDrag(event: PointerEvent<HTMLElement>, mode: DragState["mode"]) {
    if (event.button !== 0 || imageBox === null || session.isSaving) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const screenWidth = event.currentTarget.closest("[data-crop-frame]")?.getBoundingClientRect().width ?? imageBox.width;
    dragRef.current = {
      mode,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startRect: rect,
      scale: image.width / screenWidth,
      isSingleSideUsed: false,
    };
    setIsDragging(true);
  }

  function continueDrag(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) {
      return;
    }
    const deltaX = (event.clientX - drag.startClientX) * drag.scale;
    const deltaY = (event.clientY - drag.startClientY) * drag.scale;
    if (drag.mode === "move") {
      updateSession({
        rect: moveCropRect({ start: drag.startRect, deltaX, deltaY, image, isAxisLocked: event.shiftKey }),
      });
      return;
    }
    const presetRatio = resolveCropRatio({ ratioId: session.ratioId, image });
    const isSingleSide = event.metaKey || event.ctrlKey;
    drag.isSingleSideUsed ||= isSingleSide;
    updateSession({
      rect: resizeCropRect({
        start: drag.startRect,
        handle: drag.mode,
        deltaX,
        deltaY,
        image,
        aspectRatio: presetRatio ?? (event.shiftKey ? drag.startRect.width / drag.startRect.height : null),
        isFromCenter: event.altKey,
        isSingleSide,
        minSize: MIN_CROP_SCREEN_SIZE * drag.scale,
      }),
    });
  }

  function endDrag(event: PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (drag === null || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;
    setIsDragging(false);
    /*
      Cmd/Ctrl let one side break the preset's ratio, so the crop is
      free-form now and the panel says so.
    */
    if (drag.isSingleSideUsed && session.ratioId !== "free") {
      updateSession({ ratioId: "free" });
    }
  }

  const cropBoxStyle = {
    left: toPercent(rect.x, image.width),
    top: toPercent(rect.y, image.height),
    width: toPercent(rect.width, image.width),
    height: toPercent(rect.height, image.height),
  };
  const cropShapeRadius =
    block.properties.shape === "circle" ? "50%" : block.properties.shape === "pill" ? "9999px" : undefined;

  return (
    <div
      ref={wrapperRef}
      className="relative select-none"
      data-image-crop="active"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <ImageBlockView block={originalBlock} resolvedStyles={originalStyles} />
      {imageBox !== null ? (
        <div
          data-crop-frame
          className="absolute z-[7]"
          style={{ left: imageBox.left, top: imageBox.top, width: imageBox.width, height: imageBox.height }}
        >
          {/*
            The dim layer: a clipped copy of the crop box whose giant shadow
            darkens everything outside the crop and nothing inside it. With
            a circle or pill shape the clear area takes that shape,
            previewing the final image.
          */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div
              className="absolute"
              style={{ ...cropBoxStyle, boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.55)", borderRadius: cropShapeRadius }}
            />
          </div>
          {/*
            The crop box and its handles sit outside the clip, so handles on
            the image's edge stay whole and grabbable.
          */}
          <div
            role="group"
            aria-label="Crop area"
            data-testid="crop-area"
            className={cn("absolute touch-none", session.isSaving ? "cursor-progress" : "cursor-move")}
            style={cropBoxStyle}
            onPointerDown={(event) => beginDrag(event, "move")}
            onPointerMove={continueDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onDoubleClick={(event) => {
              event.stopPropagation();
              void applyCrop();
            }}
          >
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 border border-white/90 shadow-[0_0_0_1px_rgb(0_0_0/0.25)]" />
            {isDragging ? (
              <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                <div className="absolute inset-y-0 left-1/3 w-px bg-white/50" />
                <div className="absolute inset-y-0 left-2/3 w-px bg-white/50" />
                <div className="absolute inset-x-0 top-1/3 h-px bg-white/50" />
                <div className="absolute inset-x-0 top-2/3 h-px bg-white/50" />
              </div>
            ) : null}
            {CROP_HANDLES.map((handle) => (
              <div
                key={handle}
                role="presentation"
                data-crop-handle={handle}
                className={cn(
                  "absolute z-10 flex size-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center touch-none",
                  HANDLE_CURSORS[handle],
                )}
                style={HANDLE_POSITIONS[handle]}
                onPointerDown={(event) => beginDrag(event, handle)}
                onPointerMove={continueDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                <span
                  className={cn(
                    "block rounded-[3px] border-2 border-primary bg-white shadow-sm",
                    handle.length === 2 ? "size-6" : handle === "n" || handle === "s" ? "h-3 w-10" : "h-10 w-3",
                  )}
                />
              </div>
            ))}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center">
              <span className="mb-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[10px] text-white tabular-nums">
                {Math.round(rect.width)} × {Math.round(rect.height)}
              </span>
            </div>
          </div>
          {session.isSaving ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="flex items-center gap-2 rounded-full border bg-background/95 px-3 py-1.5 text-xs font-medium text-foreground shadow-sm">
                <Loader2 className="size-4 animate-spin text-muted-foreground" />
                Saving crop…
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
