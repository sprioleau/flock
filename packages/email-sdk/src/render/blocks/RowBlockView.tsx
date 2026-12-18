import type { ReactNode } from "react";
import { Row } from "react-email";
import type { RowBlock } from "../../schema/blocks";
import { MOBILE_GUTTER_CLASS, MOBILE_STACK_GROUP_CLASS } from "../mobile";
import { boxSurfaceStyle, getHasBoxBorder, type ResolvedRowStyles } from "../styles";
import { BadgedContent, withHorizontalGaps } from "./box";
import { blockPaddingStyle, type BlockAnnotation } from "./shared";

export interface RowBlockViewProps {
  block: RowBlock;
  resolvedStyles: ResolvedRowStyles;
  children?: ReactNode;
  /*
    Analysis-only stamp carrying this block's id onto the outermost element.
    Empty (and therefore absent from the HTML) on every ordinary render —
    see BLOCK_ANNOTATION_ATTRIBUTE in ./shared.
  */
  annotation?: BlockAnnotation;
  /*
    Whether this row's columns stack on phones (see ../mobile). Its gap
    cells are then hidden there, and an aligned group fills the width.
  */
  shouldStackOnMobile?: boolean;
  /*
    Whether every column has a fixed or "fit" width. A placed group of such
    columns is held at 1% so the full-width tables inside its blocks cannot
    stretch it across the row; its cells do not wrap, so it sizes to them.
  */
  shouldShrinkToContent?: boolean;
  /*
    The pixels a shrinking group's pixel columns need (from
    getFixedRowGroupWidth). The group keeps its 1% width but cannot shrink
    below this, or below the row on a narrow screen, so text that may wrap
    cannot squeeze those columns.
  */
  fixedGroupWidth?: number;
}

/*
  Whether a placed row should shrink to its content: every child is a
  column with a fixed or "fit" width. Shared by the email renderer and the
  editor canvas so both draw the same group.
*/
export function getShouldShrinkRowToContent(children: ReadonlyArray<{ type: string; properties?: object | null }>): boolean {
  return (
    children.length > 0 &&
    children.every((child) => child.type === "column" && (child.properties as { width?: unknown } | null | undefined)?.width !== undefined)
  );
}

/*
  The width a placed group's pixel columns take: each one's width, padding
  (which includes its gutter) and border, plus the row's gaps. "Fit"
  columns add nothing (they hold their own width: they do not wrap).
  Undefined when the group has no pixel column. Shared by the email
  renderer and the editor canvas.

  Why it matters: a 1% group sizes to its content's narrowest width, and
  text that may break anywhere is one character wide at its narrowest. With
  no image beside it to hold the group open (one that has not loaded, or a
  text-only group), a text column collapsed into a strip one letter wide.
*/
export function getFixedRowGroupWidth({
  columns,
  gap,
}: {
  columns: ReadonlyArray<{ width: unknown; paddingLeft: number; paddingRight: number; borderSize?: number | undefined }>;
  gap: number | undefined;
}): number | undefined {
  const pixelColumns = columns.filter((column) => typeof column.width === "number");
  if (pixelColumns.length === 0) {
    return undefined;
  }
  const cells = pixelColumns.reduce(
    (sum, column) => sum + (column.width as number) + column.paddingLeft + column.paddingRight + 2 * (column.borderSize ?? 0),
    0,
  );
  const gaps = gap !== undefined && gap > 0 ? gap * (columns.length - 1) : 0;
  return cells + gaps;
}

/*
  row → React Email <Row>. Children must be ColumnBlockViews (td cells).

  Row box styles (padding, background, border, corners, shadow, minimum
  height) live on a wrapping table cell, not the <Row> table itself: <Row>
  renders a border-collapsed table, and collapsed tables ignore padding
  (both in browsers and email clients). A <td> is the one surface every
  client honors for BOTH padding and background-color — the same trick
  React Email's Section uses internally, and the same surface the column,
  text, and image blocks paint their own backgrounds on.

  With a badge, the padding moves to an inner cell so an edge badge can sit
  flush on the box's edge (see ./box).

  The wrapper is emitted ONLY when the row actually carries box styles, so
  an unstyled row still renders the bare <Row> markup it always has (the
  golden snapshots are the proof).
*/
export function RowBlockView({ resolvedStyles, children, annotation = {}, shouldStackOnMobile = false, shouldShrinkToContent = false, fixedGroupWidth }: RowBlockViewProps) {
  const { paddingTop, paddingBottom, paddingLeft, paddingRight, align, badge } = resolvedStyles;
  const hasPadding = paddingTop > 0 || paddingBottom > 0 || paddingLeft > 0 || paddingRight > 0;
  const surfaceStyle = boxSurfaceStyle(resolvedStyles);
  const hasBox = hasPadding || Object.keys(surfaceStyle).length > 0 || badge !== undefined;
  const cells = withHorizontalGaps({
    cells: children,
    gap: resolvedStyles.gap,
    className: shouldStackOnMobile ? MOBILE_GUTTER_CLASS : undefined,
  });

  /*
    A group placed left, center or right: the <Row> table shrinks to its
    cells and is aligned inside a full-width cell of its own, so a left or
    right float never wraps the content that follows around it.
  */
  function renderGroup(groupAnnotation: BlockAnnotation): ReactNode {
    if (align === undefined) {
      return <Row {...groupAnnotation}>{cells}</Row>;
    }
    return (
      <table
        {...groupAnnotation}
        role="presentation"
        width="100%"
        cellPadding={0}
        cellSpacing={0}
        style={{ borderCollapse: "collapse" }}
      >
        <tbody>
          <tr>
            <td align={align}>
              <Row
                align={align}
                width={undefined}
                {...(shouldShrinkToContent
                  ? { style: { width: "1%", ...(fixedGroupWidth === undefined ? {} : { minWidth: `min(${fixedGroupWidth}px, 100%)` }) } }
                  : {})}
                {...(shouldStackOnMobile ? { className: MOBILE_STACK_GROUP_CLASS } : {})}
              >
                {cells}
              </Row>
            </td>
          </tr>
        </tbody>
      </table>
    );
  }

  if (!hasBox) {
    /*
      No wrapper cell: the group IS the outermost element, so it wears the
      stamp.
    */
    return <>{renderGroup(annotation)}</>;
  }

  /*
    Corners and borders need separated borders to show on a cell.
  */
  const hasSeparateBorders = getHasBoxBorder(resolvedStyles) || (resolvedStyles.borderRadius ?? 0) > 0;
  const paddingStyle = blockPaddingStyle(resolvedStyles);
  return (
    <table
      {...annotation}
      role="presentation"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      style={{ borderCollapse: hasSeparateBorders ? "separate" : "collapse" }}
    >
      <tbody>
        <tr>
          <td style={{ ...(badge === undefined ? paddingStyle : {}), ...surfaceStyle }}>
            <BadgedContent box={resolvedStyles} paddingStyle={paddingStyle}>
              {renderGroup({})}
            </BadgedContent>
          </td>
        </tr>
      </tbody>
    </table>
  );
}
