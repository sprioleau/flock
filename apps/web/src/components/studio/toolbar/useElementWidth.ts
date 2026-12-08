"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

/*
  The element's current border-box width, kept live by a ResizeObserver.
  Null until the first measurement. Measured in a LAYOUT effect so the first
  real value lands before the browser paints, and the toolbar never flashes
  its wide layout at a narrow width.
*/
export function useElementWidth(ref: RefObject<HTMLElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) {
      return;
    }
    setWidth(element.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(() => {
      setWidth(element.getBoundingClientRect().width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}
