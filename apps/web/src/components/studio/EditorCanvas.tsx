"use client";

import { useMemo, type CSSProperties } from "react";
import { PlusIcon } from "lucide-react";
import { findPhotoSeams, inflate, previousSectionOf, resolveRootBlockStyles, ROOT_BLOCK_ID } from "@flock/email-sdk";
import { Button } from "@/components/ui/button";
import { useEditorStore, useEditorStoreApi } from "@/lib/editor-store";
import { cn } from "@/lib/utils";
import { createDefaultSection, generateUniqueBlockId } from "./block-defaults";
import { resolveSectionInsertPosition } from "./add-blocks/section-insert-position";
import { useSectionHoverPreviewStore } from "./add-blocks/section-hover-preview-store";
import { EmailWebFonts } from "./EmailWebFonts";
import { CanvasNode } from "./CanvasNode";
import { DividerSeamButton } from "./dividers/DividerSeamButton";
import { getDividableSeamIds } from "@/lib/dividers/divider-editing";
import { CommentPinsOverlay } from "./comments/CommentPinsOverlay";
import { CommentsModeOverlay } from "./comments/CommentsModeOverlay";
import { PersonaCursorOverlay } from "./presence/PersonaCursorOverlay";
import { PointerPresenceOverlay } from "./presence/PointerPresenceOverlay";
import { SectionHoverPreviewGhost } from "./section-preview/SectionHoverPreviewGhost";
import {
  CANVAS_HEADROOM_BOTTOM_CSS,
  CANVAS_HEADROOM_TOP_CSS,
} from "@/lib/email-preview/canvas-headroom";

/*
  The editing canvas: the store's document inflated and rendered through the
  SDK's block views (visual parity with the email HTML), wrapped in
  interactive shells. Rendered in-page — the sandboxed iframe lives in the
  HTML preview dialog. Clicking empty canvas clears the selection.

  Layout mirrors the emitted email: the email surface (emailBackgroundColor)
  spans the full canvas width so each section's outer band renders
  full-bleed, with only the section's inner Container centered at
  contentWidth (SectionBlockView). The mobile toggle bounds the whole
  surface to a 375px frame — outer bands then fill the frame.
*/
export function EditorCanvas() {
  const doc = useEditorStore((state) => state.doc);
  const viewport = useEditorStore((state) => state.viewport);
  const selectBlock = useEditorStore((state) => state.selectBlock);
  const dispatch = useEditorStore((state) => state.dispatch);
  const documentId = useEditorStore((state) => state.documentId);
  const editorStoreApi = useEditorStoreApi();
  /*
    The section gallery's hover preview, when it targets THIS frame's
    document (the active one): a client-only ghost spliced in among the
    real sections at the index a click would insert at. The selection is
    read at hover time rather than subscribed to, so selection changes
    never re-render the canvas for it.
  */
  const hoverPreviewTemplateId = useSectionHoverPreviewStore((state) =>
    state.preview !== null && state.preview.documentId === documentId
      ? state.preview.templateId
      : null,
  );

  const tree = useMemo(() => inflate(doc), [doc]);
  const rootStyles = resolveRootBlockStyles(tree.block);
  const globals = tree.block.properties.globals;

  const hoverPreviewIndex = useMemo(
    () =>
      hoverPreviewTemplateId === null
        ? null
        : resolveSectionInsertPosition({
            doc,
            selectedBlockId: editorStoreApi.getState().selectedBlockId,
            templateId: hoverPreviewTemplateId,
          }).index,
    [doc, editorStoreApi, hoverPreviewTemplateId],
  );
  const dividableSeamIds = useMemo(() => getDividableSeamIds(doc), [doc]);
  const photoSeams = findPhotoSeams(tree.children);
  const sectionNodes = tree.children.flatMap((child, index) => {
    if (photoSeams.joinedDividerIds.has(child.block.id)) {
      return [];
    }
    const node = (
      <CanvasNode
        key={child.block.id}
        node={child}
        globals={globals}
        previousSection={previousSectionOf(tree.children, index)}
        photoEdges={photoSeams.edgesBySectionId.get(child.block.id)}
      />
    );
    /*
      A seam between two sections offers a divider on hover (see
      DividerSeamButton). It takes no height on the canvas.
    */
    return dividableSeamIds.has(child.block.id)
      ? [node, <DividerSeamButton key={`seam-${child.block.id}`} afterSectionId={child.block.id} />]
      : [node];
  });
  if (hoverPreviewTemplateId !== null && hoverPreviewIndex !== null) {
    /*
      The preview index counts sections; the list also holds seam buttons,
      and leaves out a divider drawn inside its photo, where the next
      section in the list stands in for it.
    */
    const anchorKey = tree.children
      .slice(hoverPreviewIndex)
      .find((child) => !photoSeams.joinedDividerIds.has(child.block.id))?.block.id;
    const anchorPosition = sectionNodes.findIndex((element) => element.key === anchorKey);
    sectionNodes.splice(
      anchorPosition === -1 ? sectionNodes.length : anchorPosition,
      0,
      <SectionHoverPreviewGhost
        key="section-hover-preview"
        templateId={hoverPreviewTemplateId}
        globals={globals}
      />,
    );
  }

  const addSection = () => {
    const root = doc[ROOT_BLOCK_ID];
    if (root === undefined) {
      return;
    }
    const id = generateUniqueBlockId({ type: "section", doc });
    dispatch({
      name: "addSection",
      section: createDefaultSection(id),
      index: root.childrenIds.length,
    });
  };

  /*
    NOTE: the @dnd-kit context lives up in StudioShell (shared with the
    right rail's Blocks palette); this canvas only carries the
    data-dnd-canvas-root marker that gates drop resolution to the ACTIVE
    frame.
  */
  return (
    <div
      /*
        No inner scroller (owner decision): the email content defines the
        frame's height, and the frames surface (DraftFramesCanvas) is the
        ONE scroll region. Pointer/persona cursor overlays live in content
        space inside, so they scroll with the email and clip at that outer
        scrollport instead.
        Matches the frames surface (DraftFramesCanvas): darker-than-panels
        chrome in dark mode; email pixels inside come from document inline
        styles and never react to the app theme.
      */
      className="email-canvas bg-neutral-200/70 dark:bg-black/40"
      onClick={() => selectBlock(null)}
      data-testid="editor-canvas"
    >
      <EmailWebFonts webFonts={tree.block.properties.webFonts} />
      <div
        className={cn(
          "relative mx-auto flex min-h-full flex-col transition-[width] duration-200",
          viewport === "mobile" ? "w-[375px] shadow-lg" : "w-full",
        )}
        style={
          {
            backgroundColor: rootStyles.emailBackgroundColor,
            /*
              Just enough headroom above the email for a top block's name
              tag: the 26px tag plus its 8px gap, on screen, at any zoom
              (owner review, 8 Dec 2026). Without it the tag of the email's
              first block was clipped under the draft's title bar. Still far
              less than the old 48px band; getSelectionChromePlacement flips
              the tag below the block if even this is not enough.
            */
            paddingTop: CANVAS_HEADROOM_TOP_CSS,
            /*
              Footroom for the action toolbar, which sits below the selected
              block, so the last block's toolbar is not clipped.
            */
            paddingBottom: CANVAS_HEADROOM_BOTTOM_CSS,
            /*
              Section outlines clip to the email content width, not the
              full-bleed band (block-level-accent).
            */
            "--email-content-width": `${rootStyles.contentWidth}px`,
          } as CSSProperties
        }
        data-viewport={viewport}
        data-dnd-canvas-root
        /*
          Which DOCUMENT this canvas renders (multi-frame editing): block ids
          repeat across forked sibling drafts, so every DOM lookup for a
          block element must be scoped to one document's canvas root.
        */
        data-canvas-document-id={documentId ?? undefined}
      >
        {sectionNodes}
        <div className="flex flex-1 items-start justify-center py-6">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={(event) => {
              event.stopPropagation();
              addSection();
            }}
          >
            <PlusIcon className="size-4" />
            Add section
          </Button>
        </div>
        {/*
          Persona cursors (multi-agent v1): simulated advisory-persona
          mice, choreographed client-side from the reactive findings query
          + persona presence status. Before the human overlay so human
          cursors paint on top.
        */}
        <PersonaCursorOverlay />
        {/*
          Pointer presence (remote cursors + local capture): inside the
          canvas root so cursors live in content space — scrolling and
          scrollport clipping come for free.
        */}
        <PointerPresenceOverlay />
        {/*
          Comments mode: the capture overlay (armed by the header toggle —
          crosshair, click drops a pin) and the open-comment pins. Same
          content-space overlay idiom as the cursors above; pins sit ABOVE
          the capture layer so threads stay clickable while the mode is
          armed.
        */}
        <CommentsModeOverlay />
        <CommentPinsOverlay />
      </div>
    </div>
  );
}
