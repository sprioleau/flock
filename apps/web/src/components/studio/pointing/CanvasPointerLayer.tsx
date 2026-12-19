"use client";

import { useEffect, useState, type PointerEventHandler, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { readCanvasViewport } from "@/lib/voice-references/canvas-targets";

/*
  A sheet over the canvas that takes the pointer, so pointing at a block
  never selects, drags or edits it. Scrolling and zooming still reach the
  canvas underneath.
*/

export function useCanvasClip() {
  const [clip, setClip] = useState(readCanvasViewport);
  useEffect(() => {
    let frame = 0;
    function tick() {
      const next = readCanvasViewport();
      setClip((current) =>
        current.left === next.left && current.top === next.top && current.right === next.right && current.bottom === next.bottom ? current : next,
      );
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);
  return clip;
}

function passWheelToCanvas(event: WheelEvent) {
  const scroller = document.querySelector<HTMLElement>("[data-frames-scroller]");
  if (scroller === null) {
    return;
  }
  event.preventDefault();
  if (event.ctrlKey || event.metaKey) {
    scroller.dispatchEvent(new WheelEvent("wheel", event));
    return;
  }
  scroller.scrollBy({ left: event.deltaX, top: event.deltaY });
}

export function CanvasPointerLayer({
  label,
  testId,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  children,
}: {
  label: string;
  testId: string;
  onPointerDown?: PointerEventHandler<HTMLDivElement>;
  onPointerMove?: PointerEventHandler<HTMLDivElement>;
  onPointerUp?: PointerEventHandler<HTMLDivElement>;
  onPointerCancel?: PointerEventHandler<HTMLDivElement>;
  children?: ReactNode;
}) {
  const clip = useCanvasClip();
  const [sheet, setSheet] = useState<HTMLDivElement | null>(null);

  /*
    React's wheel listeners are passive, and this one has to stop the page
    from handling the same wheel.
  */
  useEffect(() => {
    if (sheet === null) {
      return;
    }
    sheet.addEventListener("wheel", passWheelToCanvas, { passive: false });
    return () => sheet.removeEventListener("wheel", passWheelToCanvas);
  }, [sheet]);

  return createPortal(
    <div
      ref={setSheet}
      role="application"
      aria-label={label}
      className="fixed z-40 cursor-crosshair touch-none overflow-hidden select-none"
      style={{ left: clip.left, top: clip.top, width: clip.right - clip.left, height: clip.bottom - clip.top }}
      data-testid={testId}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {children}
    </div>,
    document.body,
  );
}
