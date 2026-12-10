import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  ColumnBlockView,
  inflate,
  type EmailDocument,
  type EmailTreeNode,
  type ResolvedColumnStyles,
} from "@flock/email-sdk";
import { CanvasNode, type CanvasNodeProps } from "./CanvasNode";

/*
  Canvas parity for the column gutter. vitest pins `environment: "node"`, so
  CanvasNode (a hook-free traversal) is called as a plain function and the
  column view it hands back is read straight off the element tree: the
  padding the canvas paints must be the padding the HTML renderer sends.
*/

const SPLIT_DOCUMENT: EmailDocument = {
  root: { id: "root", type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: {} },
  sec_aaaa: { id: "sec_aaaa", type: "section", parentId: "root", childrenIds: ["row_aaaa"], properties: {} },
  row_aaaa: { id: "row_aaaa", type: "row", parentId: "sec_aaaa", childrenIds: ["col_text", "col_imgs"], properties: {} },
  col_text: { id: "col_text", type: "column", parentId: "row_aaaa", childrenIds: ["txt_aaaa"], properties: { widthPercent: 55 } },
  col_imgs: { id: "col_imgs", type: "column", parentId: "row_aaaa", childrenIds: ["img_aaaa"], properties: { widthPercent: 45 } },
  txt_aaaa: {
    id: "txt_aaaa",
    type: "text",
    parentId: "col_text",
    childrenIds: [],
    properties: { text: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Copy" }] }] } },
  },
  img_aaaa: {
    id: "img_aaaa",
    type: "image",
    parentId: "col_imgs",
    childrenIds: [],
    properties: { src: "https://example.com/a.png", alt: "A photo" },
  },
};

function findElements(node: ReactNode, predicate: (element: ReactElement) => boolean): ReactElement[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => findElements(child, predicate));
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) {
    return [];
  }
  return [...(predicate(node) ? [node] : []), ...findElements(node.props.children, predicate)];
}

function renderedColumnPaddings(): [number, number][] {
  const tree = inflate(SPLIT_DOCUMENT);
  const row = tree.children[0]!.children[0] as EmailTreeNode;
  const rowElement = CanvasNode({ node: row, globals: undefined });
  const columnNodes = findElements(rowElement, (element) => element.type === CanvasNode);
  return columnNodes.map((columnNode) => {
    const columnElement = CanvasNode(columnNode.props as CanvasNodeProps);
    const [view] = findElements(columnElement, (element) => element.type === ColumnBlockView);
    const styles = (view!.props as { resolvedStyles: ResolvedColumnStyles }).resolvedStyles;
    return [styles.paddingLeft, styles.paddingRight];
  });
}

describe("CanvasNode columns", () => {
  it("paints the same gutter between copy and picture that the sent email has", () => {
    expect(renderedColumnPaddings()).toEqual([
      [0, 12],
      [12, 0],
    ]);
  });
});
