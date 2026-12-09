"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/*
  Mounts `children` only once the placeholder scrolls near the viewport, and
  keeps them mounted after: a gallery of rendered section miniatures then
  costs only what the user has actually scrolled to.
*/
export function LazyMount({
  children,
  placeholderClassName,
  rootMargin = "200px",
}: {
  children: ReactNode;
  placeholderClassName?: string;
  rootMargin?: string;
}) {
  const placeholderRef = useRef<HTMLDivElement | null>(null);
  /*
    Without IntersectionObserver (old engines, jsdom) mount straight away.
  */
  const [isMounted, setIsMounted] = useState(() => typeof IntersectionObserver === "undefined");

  useEffect(() => {
    const element = placeholderRef.current;
    if (isMounted || element === null) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsMounted(true);
          observer.disconnect();
        }
      },
      { rootMargin },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [isMounted, rootMargin]);

  if (isMounted) {
    return <>{children}</>;
  }
  return <div ref={placeholderRef} className={placeholderClassName} aria-hidden />;
}
