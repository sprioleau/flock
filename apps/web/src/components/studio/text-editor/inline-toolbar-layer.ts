"use client";

import { useEffect } from "react";
import { CANVAS_ZOOM_CHANGE_EVENT } from "../canvas-zoom-event";

/*
  The top layer the inline formatting toolbar renders into (owner review,
  8 Dec 2026). Inside the draft it was zoomed with the canvas and clipped
  by the draft card, so options at its ends were cut off. On <body> it is
  above every draft, at screen size, free to extend past the card.

  The layer carries `data-inline-text-editor` so the editor's theme bridge
  (inline-text-editor.css) still paints it, and its own marker so the
  editor's outside-click commit can tell "inside the toolbar" from
  "elsewhere on the page".
*/
const LAYER_ATTRIBUTE = "data-inline-toolbar-layer";

export function getInlineToolbarLayer(): HTMLElement {
  const existing = document.querySelector<HTMLElement>(`[${LAYER_ATTRIBUTE}]`);
  if (existing !== null) {
    return existing;
  }
  const layer = document.createElement("div");
  layer.setAttribute(LAYER_ATTRIBUTE, "");
  layer.setAttribute("data-inline-text-editor", "");
  document.body.appendChild(layer);
  return layer;
}

export function getIsInInlineToolbarLayer(target: Node): boolean {
  const element = target instanceof Element ? target : target.parentElement;
  return element?.closest(`[${LAYER_ATTRIBUTE}]`) != null;
}

/*
  The toolbar repositions on window scroll and resize only, but the canvas
  scrolls inside its own scroller and zooms without resizing anything. While
  an editor is open, both are forwarded as a window event so the toolbar
  stays on its selection.
*/
export function useInlineToolbarFollowsScroll(): void {
  useEffect(() => {
    const handleInnerScroll = (event: Event) => {
      if (event.target instanceof Element) {
        window.dispatchEvent(new Event("scroll"));
      }
    };
    const handleZoom = () => window.dispatchEvent(new Event("resize"));
    document.addEventListener("scroll", handleInnerScroll, true);
    window.addEventListener(CANVAS_ZOOM_CHANGE_EVENT, handleZoom);
    return () => {
      document.removeEventListener("scroll", handleInnerScroll, true);
      window.removeEventListener(CANVAS_ZOOM_CHANGE_EVENT, handleZoom);
    };
  }, []);
}
