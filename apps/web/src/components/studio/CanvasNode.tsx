"use client";

import {
  CodeBlockView,
  ColumnBlockView,
  DividerBlockView,
  LinkBlockView,
  previousSectionOf,
  resolveJoinedDividerStyles,
  resolveBlockStyles,
  resolveChildAvailableWidth,
  resolveColumnStylesInRow,
  resolveSectionStylesInFlow,
  resolveSurfaceGlobals,
  RowBlockView,
  getFixedRowGroupWidth,
  getShouldShrinkRowToContent,
  SectionBlockView,
  SpacerBlockView,
  type EmailTreeNode,
  type GlobalStyles,
  type PhotoSectionEdges,
  type SectionBlock,
} from "@flock/email-sdk";
import { BlockShell } from "./BlockShell";
import { EmptyColumnDropZone } from "./drop-zone/EmptyColumnDropZone";
import { ButtonBlockCanvasSlot } from "./button-editor/ButtonBlockCanvasSlot";
import { ImageBlockCanvasSlot } from "./ImageBlockCanvasSlot";
import { TextBlockCanvasSlot } from "./text-editor/TextBlockCanvasSlot";

export interface CanvasNodeProps {
  node: EmailTreeNode;
  globals: GlobalStyles | undefined;
  /*
    The section directly above, so a continuing band starts flush exactly as
    the HTML renderer draws it.
  */
  previousSection?: SectionBlock;
  /*
    Dividers that cut into this section's photo: drawn inside it, exactly
    as the HTML renderer does, each still a selectable section of its own.
  */
  photoEdges?: PhotoSectionEdges;
  isJoinedDivider?: boolean;
  /*
    For a column: the row it sits in, which decides its gutter exactly as
    the HTML renderer does.
  */
  parentRow?: EmailTreeNode;
  /*
    Width of the box this block sits in, worked out exactly as the HTML
    renderer does, so an image's shape is sized the same on both.
  */
  availableWidth?: number;
}

/*
  Recursive canvas traversal — the same SDK block views the HTML renderer
  uses (visual parity), each wrapped in an interactive BlockShell.

  Column is the one exception: its view renders a <td>, which cannot be
  wrapped in a div without breaking the table row, so its shell goes INSIDE
  the cell around the column's content (or around its drop zone when the
  column is empty).
*/
export function CanvasNode({
  node,
  globals,
  previousSection,
  photoEdges,
  isJoinedDivider = false,
  parentRow,
  availableWidth,
}: CanvasNodeProps) {
  const { block } = node;
  /*
    A band or inverse section recolors its subtree for its surface, exactly
    as the HTML renderer does.
  */
  const childGlobals = block.type === "section" ? resolveSurfaceGlobals({ globals, section: block }) : globals;
  const children = node.children.map((child, index) => (
    <CanvasNode
      key={child.block.id}
      node={child}
      globals={childGlobals}
      previousSection={previousSectionOf(node.children, index)}
      parentRow={block.type === "row" ? node : undefined}
      availableWidth={resolveChildAvailableWidth({ node, child, globals, previousSection, availableWidth, parentRow })}
    />
  ));

  switch (block.type) {
    case "section": {
      const sectionStyles = resolveSectionStylesInFlow({ globals, section: block, previousSection });
      const renderEdge = (edge: EmailTreeNode | undefined) =>
        edge === undefined ? undefined : <CanvasNode node={edge} globals={globals} isJoinedDivider />;
      return (
        <BlockShell block={block}>
          {/*
            Adding blocks happens through the right rail's Blocks tab
            (drag in or click-to-add) — the old per-section ghost
            "+ Add block" menu is gone (owner decision 2026-07-30).
          */}
          <SectionBlockView
            block={block}
            resolvedStyles={isJoinedDivider ? resolveJoinedDividerStyles(sectionStyles) : sectionStyles}
            topEdge={renderEdge(photoEdges?.top)}
            bottomEdge={renderEdge(photoEdges?.bottom)}
          >
            {children}
          </SectionBlockView>
        </BlockShell>
      );
    }
    case "row":
      return (
        <BlockShell block={block}>
          <RowBlockView
            block={block}
            resolvedStyles={resolveBlockStyles(globals, block)}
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
        </BlockShell>
      );
    case "column":
      return (
        <ColumnBlockView
          block={block}
          resolvedStyles={
            parentRow === undefined
              ? resolveBlockStyles(globals, block)
              : resolveColumnStylesInRow({ globals, row: parentRow, column: block })
          }
        >
          <BlockShell block={block} className="min-h-6">
            {/*
              An empty column is a slot: an editor-only drop zone (export
              strips empty columns, so it never reaches sent HTML).
            */}
            {node.children.length === 0 ? <EmptyColumnDropZone columnId={block.id} /> : children}
          </BlockShell>
        </ColumnBlockView>
      );
    case "text":
      return (
        <BlockShell block={block}>
          <TextBlockCanvasSlot
            block={block}
            resolvedStyles={resolveBlockStyles(globals, block)}
          />
        </BlockShell>
      );
    case "button":
      /*
        The canvas slot swaps in the single-line label editor while this
        button's inline editing session is open.
      */
      return (
        <BlockShell block={block}>
          <ButtonBlockCanvasSlot block={block} resolvedStyles={resolveBlockStyles(globals, block)} />
        </BlockShell>
      );
    case "image":
      /*
        The canvas slot layers the ephemeral AI-generation preview (data-URI
        instant paint + status overlay) over the shared SDK view.
      */
      return (
        <BlockShell block={block}>
          <ImageBlockCanvasSlot
            block={block}
            resolvedStyles={resolveBlockStyles(globals, block)}
            availableWidth={availableWidth}
          />
        </BlockShell>
      );
    case "divider":
      return (
        <BlockShell block={block}>
          <DividerBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} />
        </BlockShell>
      );
    case "link":
      return (
        <BlockShell block={block}>
          <LinkBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} />
        </BlockShell>
      );
    case "code":
      return (
        <BlockShell block={block}>
          <CodeBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} />
        </BlockShell>
      );
    case "spacer":
      return (
        <BlockShell block={block}>
          <SpacerBlockView block={block} resolvedStyles={resolveBlockStyles(globals, block)} />
        </BlockShell>
      );
    case "root":
      /*
        The root is rendered by EditorCanvas itself; it never recurses here.
      */
      return null;
  }
}
