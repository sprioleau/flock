import type { BlockId } from "../schema/ids";
import type { GlobalStyles } from "../schema/globals";
import type { EmailDocument } from "../store/document";
import { stripEmptyColumnSlots } from "../store/empty-slots";
import { checkDocumentIntegrity } from "../store/integrity";
import { inflate, type EmailTreeNode } from "../store/tree";
import {
  resolveBlockStyles,
  resolveColumnStylesInRow,
  resolveGlobalStyles,
  resolveSectionStylesInFlow,
  type ResolvedPadding,
} from "./styles";

/*
  The widest an image block can render: the box it sits in (content width,
  less the section's and row's side padding, the column's share, its
  padding and gutter) less the image block's own side padding. Widths
  follow the renderer exactly (the same arithmetic as ./estimate-fill-row).

  The image panel's width slider measures against this, not the email's
  content width: an image in a 45% column of a 600px email is at most
  ~236px wide, so a slider whose 100% meant 600px did nothing at all from
  100% down to 40%. The stored `width` stays pixels (what the renderer
  writes into the <img width> attribute), so existing documents render
  exactly as before.

  Null when the block is not an image in a whole document.
*/
export function getImageAvailableWidth(document: EmailDocument, imageId: BlockId): number | null {
  const image = document[imageId];
  if (image?.type !== "image" || !checkDocumentIntegrity(document).isValid) {
    return null;
  }
  const tree = inflate(stripEmptyColumnSlots(document));
  const globals = tree.block.properties.globals;
  const contentWidth = resolveGlobalStyles(globals).contentWidth;
  for (const section of tree.children) {
    if (section.block.type !== "section") {
      continue;
    }
    const styles = resolveSectionStylesInFlow({ globals, section: section.block, previousSection: undefined });
    const found = findWidth({ node: section, width: contentWidth - horizontalPadding(styles), imageId, globals });
    if (found !== null) {
      return Math.max(1, Math.floor(found));
    }
  }
  return null;
}

function horizontalPadding(padding: ResolvedPadding): number {
  return padding.paddingLeft + padding.paddingRight;
}

function findWidth({
  node,
  width,
  imageId,
  globals,
}: {
  node: EmailTreeNode;
  width: number;
  imageId: BlockId;
  globals: GlobalStyles | undefined;
}): number | null {
  for (const child of node.children) {
    const { block } = child;
    if (block.id === imageId && block.type === "image") {
      return width - horizontalPadding(resolveBlockStyles(globals, block));
    }
    if (block.type !== "row") {
      continue;
    }
    const rowInner = width - horizontalPadding(resolveBlockStyles(globals, block));
    const columns = child.children.filter((column) => column.block.type === "column");
    for (const column of columns) {
      if (column.block.type !== "column") {
        continue;
      }
      const share = column.block.properties.widthPercent ?? 100 / Math.max(columns.length, 1);
      const padding = resolveColumnStylesInRow({ globals, row: child, column: column.block });
      const found = findWidth({
        node: column,
        width: (rowInner * share) / 100 - horizontalPadding(padding),
        imageId,
        globals,
      });
      if (found !== null) {
        return found;
      }
    }
  }
  return null;
}
