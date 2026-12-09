"use client";

import { useEffect, useMemo, useRef, type CSSProperties } from "react";
import { getSectionTemplate, inflate, type GlobalStyles } from "@flock/email-sdk";
import { buildSectionTemplatePreviewDoc } from "../add-blocks/section-template-build";
import { usePreviewImagePool } from "../add-blocks/use-preview-image-pool";
import { ReadOnlyNode } from "../history/ReadOnlyEmailPreview";

/*
  The section gallery's hover preview, rendered INSIDE the draft on the
  canvas at the spot a click would add it. It is the same template build the
  gallery thumbnail shows (draft globals, the user's own images), drawn
  through the same non-interactive SDK block views the history preview uses,
  so it looks exactly like a real section — but it is pure client overlay:
  no block shells, no selection, no drop target, no document write.

  Treatment: a subtle accent outline and a "Preview" pill, both sized in
  screen pixels at any canvas zoom; the whole thing ignores the pointer.
  It scrolls into view only when it would otherwise be entirely off-screen,
  so browsing tiles that preview at the same visible spot never moves the
  canvas.
*/
export function SectionHoverPreviewGhost({
  templateId,
  globals,
}: {
  templateId: string;
  globals: GlobalStyles | undefined;
}) {
  const imagePool = usePreviewImagePool();
  const sectionNode = useMemo(() => {
    const doc = buildSectionTemplatePreviewDoc({ templateId, globals, imagePool });
    return doc === null ? null : (inflate(doc).children[0] ?? null);
  }, [templateId, globals, imagePool]);
  const templateName = getSectionTemplate(templateId)?.name ?? "section";

  const containerRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = containerRef.current;
    if (element === null || typeof IntersectionObserver === "undefined") {
      return;
    }
    /*
      One-shot: the first callback reports the current visibility, clipped
      by the frames surface's scrollport.
    */
    const observer = new IntersectionObserver((entries) => {
      observer.disconnect();
      if (!entries.some((entry) => entry.isIntersecting)) {
        element.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [templateId]);

  if (sectionNode === null) {
    return null;
  }
  return (
    <div
      ref={containerRef}
      className="pointer-events-none relative select-none"
      style={
        {
          outline: "calc(2px / var(--canvas-zoom, 1)) solid var(--color-primary)",
          outlineOffset: "calc(-2px / var(--canvas-zoom, 1))",
        } as CSSProperties
      }
      aria-label={`Preview of ${templateName}`}
      role="img"
      data-testid="section-hover-preview"
      data-template-id={templateId}
    >
      <div className="opacity-90">
        <ReadOnlyNode node={sectionNode} globals={globals} />
      </div>
      <span
        className="absolute rounded-full bg-primary font-medium text-primary-foreground shadow-sm"
        style={{
          top: "calc(6px / var(--canvas-zoom, 1))",
          left: "calc(6px / var(--canvas-zoom, 1))",
          padding: "calc(2px / var(--canvas-zoom, 1)) calc(8px / var(--canvas-zoom, 1))",
          fontSize: "calc(11px / var(--canvas-zoom, 1))",
          lineHeight: 1.4,
        }}
      >
        Preview
      </span>
    </div>
  );
}
