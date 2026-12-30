"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ButtonBlockView,
  CodeBlockView,
  ColumnBlockView,
  DividerBlockView,
  findPhotoSeams,
  getFixedRowGroupWidth,
  getShouldShrinkRowToContent,
  ImageBlockView,
  inflate,
  LinkBlockView,
  resolveBlockStyles,
  resolveColumnStylesInRow,
  resolveJoinedDividerStyles,
  resolveRootBlockStyles,
  RowBlockView,
  SectionBlockView,
  SpacerBlockView,
  TextBlockView,
  type EmailDocument,
  type EmailTreeNode,
  type GlobalStyles,
  type PhotoSectionEdges,
} from "@flock/email-sdk";
import { EmailWebFonts } from "../EmailWebFonts";

/*
  A historical document rendered through the SAME SDK block views the canvas
  uses (visual parity), but with NO interactive shells: no selection, no
  drag, no inline editing, no add-block affordances. `pointer-events-none`
  on the surface guarantees nothing inside is clickable. The whole email is
  laid out at its natural width and scaled down via CSS `zoom` (which,
  unlike `transform: scale`, keeps layout height in sync — no corrected
  height wrapper, so scroll height, the pinned footer, and the pane's
  visible scrollbar all just work).

  The zoom factor is MEASURED, not hardcoded: a ResizeObserver on the
  wrapper computes containerWidth / PREVIEW_LAYOUT_WIDTH_PX (the
  pointer-presence overlay's measuring pattern), so the scaled email fits
  its container exactly at any drawer width — symmetric by construction, no
  outer-background sliver on one edge, no clipped edge on the other.
*/

/*
  Natural layout width the preview is composed at before scaling.
*/
const PREVIEW_LAYOUT_WIDTH_PX = 640;

/*
  Pre-measure fallback (one frame at most), ≈ the historical drawer fit.
*/
const PREVIEW_FALLBACK_ZOOM = 0.62;

/*
  Measured zoom that makes the 640px layout fill `element` exactly.
*/
function useFitZoom(): { containerRef: React.RefObject<HTMLDivElement | null>; zoom: number } {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);

  useEffect(() => {
    const element = containerRef.current;
    if (element === null) {
      return;
    }
    const measure = (): void => {
      /*
        clientWidth excludes the wrapper's border, so the zoomed content
        fits the border box exactly (no remainder to clip or show through).
      */
      if (element.clientWidth > 0) {
        setZoom(element.clientWidth / PREVIEW_LAYOUT_WIDTH_PX);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return { containerRef, zoom: zoom ?? PREVIEW_FALLBACK_ZOOM };
}

/*
  Exported for the canvas's section hover preview, which renders one
  section inline through the same non-interactive path.
*/
export function ReadOnlyNode({
  node,
  globals,
  parentRow,
  photoEdges,
  isJoinedDivider = false,
}: {
  node: EmailTreeNode;
  globals: GlobalStyles | undefined;
  /*
    For a column: the row it sits in, which decides its gutter.
  */
  parentRow?: EmailTreeNode;
  /*
    For a section with a photo: the dividers that cut into it.
  */
  photoEdges?: PhotoSectionEdges;
  isJoinedDivider?: boolean;
}) {
  const { block } = node;
  /*
    Stamps each block with its id and type, so spoken references ("this
    section" with the pointer over a sibling draft) can find it by geometry:
    the preview has pointer-events off, so elementFromPoint never reaches it.
  */
  const annotation = {
    "data-flock-block-id": block.id,
    "data-flock-block-type": block.type,
  } as { "data-flock-block-id": string };
  const children = node.children.map((child) => (
    <ReadOnlyNode
      key={child.block.id}
      node={child}
      globals={globals}
      parentRow={block.type === "row" ? node : undefined}
    />
  ));

  switch (block.type) {
    case "section": {
      const sectionStyles = resolveBlockStyles(globals, block);
      const renderEdge = (edge: EmailTreeNode | undefined) =>
        edge === undefined ? undefined : <ReadOnlyNode node={edge} globals={globals} isJoinedDivider />;
      return (
        <SectionBlockView
          block={block}
          resolvedStyles={isJoinedDivider ? resolveJoinedDividerStyles(sectionStyles) : sectionStyles}
          annotation={annotation}
          topEdge={renderEdge(photoEdges?.top)}
          bottomEdge={renderEdge(photoEdges?.bottom)}
        >
          {children}
        </SectionBlockView>
      );
    }
    case "row":
      return (
        <RowBlockView
          block={block}
          resolvedStyles={resolveBlockStyles(globals, block)}
          annotation={annotation}
          shouldShrinkToContent={getShouldShrinkRowToContent(node.children.map((child) => child.block))}
          fixedGroupWidth={getFixedRowGroupWidth({
            columns: node.children
              .map((child) => child.block)
              .filter((child) => child.type === "column")
              .map((column) => resolveColumnStylesInRow({ globals, row: node, column })),
            gap: block.properties.gap,
          })}
        >
          {children}
        </RowBlockView>
      );
    case "column":
      return (
        <ColumnBlockView
          annotation={annotation}
          block={block}
          resolvedStyles={
            parentRow === undefined
              ? resolveBlockStyles(globals, block)
              : resolveColumnStylesInRow({ globals, row: parentRow, column: block })
          }
        >
          {children}
        </ColumnBlockView>
      );
    case "text":
      return <TextBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} annotation={annotation} />;
    case "button":
      return <ButtonBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} annotation={annotation} />;
    case "image":
      return <ImageBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} annotation={annotation} />;
    case "divider":
      return <DividerBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} annotation={annotation} />;
    case "link":
      return <LinkBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} annotation={annotation} />;
    case "code":
      return <CodeBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} annotation={annotation} />;
    case "spacer":
      return <SpacerBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} annotation={annotation} />;
    case "root":
      /*
        The root surface is rendered by ReadOnlyEmailPreview itself.
      */
      return null;
  }
}

export function ReadOnlyEmailPreview({
  doc,
  sectionIds,
  markedSectionIds,
}: {
  doc: EmailDocument;
  /*
    Draw only these sections, for a close look at part of an email.
  */
  sectionIds?: readonly string[];
  /*
    Sections to outline as the ones that changed.
  */
  markedSectionIds?: readonly string[];
}) {
  const tree = useMemo(() => inflate(doc), [doc]);
  const rootStyles = resolveRootBlockStyles(tree.block);
  /*
    Worked out over the sections shown, so a divider previewed without its
    photo still draws on its own.
  */
  const visibleSections = tree.children.filter((child) => sectionIds === undefined || sectionIds.includes(child.block.id));
  const photoSeams = findPhotoSeams(visibleSections);
  const globals = tree.block.properties.globals;
  const { containerRef, zoom } = useFitZoom();

  return (
    <div
      ref={containerRef}
      className="overflow-x-hidden rounded-md border"
      data-testid="history-version-preview"
    >
      <EmailWebFonts webFonts={tree.block.properties.webFonts} />
      {/*
        mx-auto is the robustness backstop (owner ask): if any measurement
        is ever stale (e.g. a platform scrollbar reflow), the residual
        remainder splits evenly instead of piling on one edge.
      */}
      {/*
        email-canvas carries the canvas's table rules (globals.css): centered
        section containers and fixed table layout. Without it each section's
        600px container sat on the left of the 640px band, leaving the gray
        email background as a strip on the right only.
      */}
      <div
        className="email-canvas pointer-events-none mx-auto select-none"
        style={{
          width: PREVIEW_LAYOUT_WIDTH_PX,
          zoom,
          backgroundColor: rootStyles.emailBackgroundColor,
        }}
      >
        {visibleSections
          .filter((child) => !photoSeams.joinedDividerIds.has(child.block.id))
          .map((child) =>
            markedSectionIds?.includes(child.block.id) === true ? (
              <div key={child.block.id} className="outline-3 -outline-offset-3 outline-primary" data-marked-section>
                <ReadOnlyNode
                  node={child}
                  globals={globals}
                  photoEdges={photoSeams.edgesBySectionId.get(child.block.id)}
                />
              </div>
            ) : (
              <ReadOnlyNode
                key={child.block.id}
                node={child}
                globals={globals}
                photoEdges={photoSeams.edgesBySectionId.get(child.block.id)}
              />
            ),
          )}
      </div>
    </div>
  );
}
