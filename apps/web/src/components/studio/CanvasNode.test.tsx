import { isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  ColumnBlockView,
  inflate,
  type EmailDocument,
  type EmailTreeNode,
  type ResolvedColumnStyles,
} from "@flock/email-sdk";
import { BlockShell } from "./BlockShell";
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

/*
  A row nested in a column (section > row > column > row > columns): the
  canvas must render the inner row inside its host column, wrap it and each
  of its columns in a BlockShell (the shell is what makes a block clickable
  and selectable), and size the inner columns against the inner row.
*/
const NESTED_DOCUMENT: EmailDocument = {
  root: { id: "root", type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: {} },
  sec_aaaa: { id: "sec_aaaa", type: "section", parentId: "root", childrenIds: ["row_outr"], properties: {} },
  row_outr: { id: "row_outr", type: "row", parentId: "sec_aaaa", childrenIds: ["col_host"], properties: {} },
  col_host: {
    id: "col_host",
    type: "column",
    parentId: "row_outr",
    childrenIds: ["row_innr"],
    properties: { borderSize: 1, borderColor: "#d4d4d8", borderRadius: 12 },
  },
  row_innr: { id: "row_innr", type: "row", parentId: "col_host", childrenIds: ["col_left", "col_rght"], properties: { gap: 16 } },
  col_left: { id: "col_left", type: "column", parentId: "row_innr", childrenIds: ["txt_left"], properties: {} },
  col_rght: { id: "col_rght", type: "column", parentId: "row_innr", childrenIds: ["txt_rght"], properties: {} },
  txt_left: {
    id: "txt_left",
    type: "text",
    parentId: "col_left",
    childrenIds: [],
    properties: { text: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Left" }] }] } },
  },
  txt_rght: {
    id: "txt_rght",
    type: "text",
    parentId: "col_rght",
    childrenIds: [],
    properties: { text: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Right" }] }] } },
  },
};

/*
  Expand a CanvasNode element one level: call it and return the CanvasNode
  elements it renders for its children.
*/
function childCanvasNodes(element: ReactElement): ReactElement[] {
  const rendered = CanvasNode(element.props as CanvasNodeProps);
  return findElements(rendered, (child) => child.type === CanvasNode);
}

function shellBlockIds(element: ReactElement): string[] {
  const rendered = CanvasNode(element.props as CanvasNodeProps);
  return findElements(rendered, (child) => child.type === BlockShell).map(
    (shell) => (shell.props as { block: { id: string } }).block.id,
  );
}

describe("CanvasNode nested rows", () => {
  const tree = inflate(NESTED_DOCUMENT);
  const outerRow = <CanvasNode node={tree.children[0]!.children[0] as EmailTreeNode} globals={undefined} availableWidth={552} />;
  const [hostColumn] = childCanvasNodes(outerRow);
  const [innerRow] = childCanvasNodes(hostColumn!);
  const innerColumns = childCanvasNodes(innerRow!);

  it("renders the inner row inside its host column, in a selectable shell", () => {
    expect((innerRow!.props as CanvasNodeProps).node.block.id).toBe("row_innr");
    expect(shellBlockIds(innerRow!)).toEqual(["row_innr"]);
  });

  it("makes each inner column selectable and lays it out against the inner row", () => {
    expect(innerColumns.map((column) => (column.props as CanvasNodeProps).node.block.id)).toEqual([
      "col_left",
      "col_rght",
    ]);
    for (const column of innerColumns) {
      const props = column.props as CanvasNodeProps;
      expect(shellBlockIds(column)).toEqual([props.node.block.id]);
      expect(props.parentRow?.block.id).toBe("row_innr");
      /*
        The host column is unpadded, so the inner row gets its 552px; the
        row's 16px gap comes off before the two columns split the rest.
      */
      expect(props.availableWidth).toBe((552 - 16) / 2);
    }
  });
});
