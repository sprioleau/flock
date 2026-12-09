"use client";

import { useEffect, useMemo, useRef } from "react";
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

  Treatment: a purple border held a few pixels outside the section with a
  "Preview" tab attached to its top-left corner, all sized in screen pixels
  at any canvas zoom; the whole thing ignores the pointer.
  It scrolls into view only when it would otherwise be entirely off-screen,
  so browsing tiles that preview at the same visible spot never moves the
  canvas.
*/
const PREVIEW_FRAME_COLOR = "#7c3aed";
const PREVIEW_FRAME_WIDTH_PX = 2;
const PREVIEW_FRAME_OFFSET_PX = 8;
/*
  The renderer's default content column width when the draft sets none.
*/
const DEFAULT_CONTENT_WIDTH_PX = 600;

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
  const contentWidth = globals?.contentWidth ?? DEFAULT_CONTENT_WIDTH_PX;
  return (
    <div
      ref={containerRef}
      className="pointer-events-none relative z-10 select-none"
      aria-label={`Preview of ${templateName}`}
      role="img"
      data-testid="section-hover-preview"
      data-template-id={templateId}
    >
      <div className="opacity-90">
        <ReadOnlyNode node={sectionNode} globals={globals} />
      </div>
      {/*
        Offset frame: a colored border held a few screen pixels outside the
        section, with the "Preview" tab sitting on its top-left corner so the
        tab and the frame read as one continuous shape.
      */}
      <div
        aria-hidden
        className="absolute"
        style={{
          /*
            Hug the centered content column (not the full-bleed band), held
            a few screen pixels outside it and never wider than the draft.
          */
          top: `calc(-${PREVIEW_FRAME_OFFSET_PX}px / var(--canvas-zoom, 1))`,
          bottom: `calc(-${PREVIEW_FRAME_OFFSET_PX}px / var(--canvas-zoom, 1))`,
          left: "50%",
          transform: "translateX(-50%)",
          width: `min(100%, calc(${contentWidth}px + ${PREVIEW_FRAME_OFFSET_PX * 2}px / var(--canvas-zoom, 1)))`,
          border: `calc(${PREVIEW_FRAME_WIDTH_PX}px / var(--canvas-zoom, 1)) solid ${PREVIEW_FRAME_COLOR}`,
          borderRadius: `0 calc(4px / var(--canvas-zoom, 1)) calc(4px / var(--canvas-zoom, 1)) calc(4px / var(--canvas-zoom, 1))`,
        }}
      >
        <span
          className="absolute font-semibold text-white"
          style={{
            bottom: "100%",
            left: `calc(-${PREVIEW_FRAME_WIDTH_PX}px / var(--canvas-zoom, 1))`,
            background: PREVIEW_FRAME_COLOR,
            borderRadius: "calc(4px / var(--canvas-zoom, 1)) calc(4px / var(--canvas-zoom, 1)) 0 0",
            padding: "calc(3px / var(--canvas-zoom, 1)) calc(8px / var(--canvas-zoom, 1))",
            fontSize: "calc(11px / var(--canvas-zoom, 1))",
            lineHeight: 1.3,
          }}
        >
          Preview
        </span>
      </div>
    </div>
  );
}
