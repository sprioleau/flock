import type { ReactNode } from "react";
import { Row } from "react-email";
import type { RowBlock } from "../../schema/blocks";
import { backgroundImageStyle, type ResolvedRowStyles } from "../styles";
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
}

/*
  row → React Email <Row>. Children must be ColumnBlockViews (td cells).

  Row padding and background live on a wrapping table cell, not the <Row>
  table itself: <Row> renders a border-collapsed table, and collapsed tables
  ignore padding (both in browsers and email clients). A <td> is the one
  surface every client honors for BOTH padding and background-color — the
  same trick React Email's Section uses internally, and the same surface the
  column, text, and image blocks paint their own backgrounds on.

  The wrapper is emitted ONLY when the row actually carries padding or a
  background, so an unstyled row still renders the bare <Row> markup it
  always has (the golden snapshots are the proof).
*/
function isCard({ borderRadius, borderSize, borderColor, edgeLabel }: ResolvedRowStyles): boolean {
  return (borderRadius ?? 0) > 0 || ((borderSize ?? 0) > 0 && borderColor !== undefined) || edgeLabel !== undefined;
}

/*
  A row drawn as a card: the border and corners go on an outer cell with no
  padding, so an edge tab can sit flush in the top-left corner; the row's
  padding and background go on an inner cell under the tab.
*/
function RowCard({ resolvedStyles, annotation, row }: { resolvedStyles: ResolvedRowStyles; annotation: BlockAnnotation; row: ReactNode }) {
  const { backgroundColor, borderRadius = 0, borderSize = 0, borderColor, edgeLabel } = resolvedStyles;
  const hasBorder = borderSize > 0 && borderColor !== undefined;
  const innerRadius = Math.max(0, borderRadius - (hasBorder ? borderSize : 0));
  const labelFill = resolvedStyles.edgeLabelColor ?? (hasBorder ? borderColor : "#1c1c1c");
  return (
    <table
      {...annotation}
      role="presentation"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      style={{ borderCollapse: "separate" }}
    >
      <tbody>
        <tr>
          <td
            style={{
              ...(hasBorder ? { border: `${borderSize}px solid ${borderColor}` } : {}),
              ...(borderRadius > 0 ? { borderRadius: `${borderRadius}px` } : {}),
              ...(backgroundColor === undefined ? {} : { backgroundColor }),
              ...backgroundImageStyle(resolvedStyles),
            }}
          >
            {edgeLabel === undefined ? null : (
              <table role="presentation" align="left" cellPadding={0} cellSpacing={0} style={{ borderCollapse: "separate" }}>
                <tbody>
                  <tr>
                    <td
                      style={{
                        backgroundColor: labelFill,
                        color: resolvedStyles.edgeLabelTextColor ?? "#ffffff",
                        fontFamily: resolvedStyles.edgeLabelFontFamily,
                        fontSize: "13px",
                        fontWeight: 600,
                        lineHeight: "18px",
                        padding: "4px 10px",
                        borderTopLeftRadius: `${innerRadius}px`,
                        borderBottomRightRadius: "6px",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {edgeLabel}
                    </td>
                  </tr>
                </tbody>
              </table>
            )}
            <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: "collapse", clear: "both" }}>
              <tbody>
                <tr>
                  <td style={blockPaddingStyle(resolvedStyles)}>{row}</td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export function RowBlockView({ resolvedStyles, children, annotation = {} }: RowBlockViewProps) {
  const { paddingTop, paddingBottom, paddingLeft, paddingRight, backgroundColor } = resolvedStyles;
  const hasPadding = paddingTop > 0 || paddingBottom > 0 || paddingLeft > 0 || paddingRight > 0;
  const hasBackgroundImage = resolvedStyles.backgroundImageUrl !== undefined;
  const row = <Row>{children}</Row>;

  if (isCard(resolvedStyles)) {
    return <RowCard resolvedStyles={resolvedStyles} annotation={annotation} row={row} />;
  }

  if (!hasPadding && backgroundColor === undefined && !hasBackgroundImage) {
    /*
      No wrapper cell: the bare <Row> IS the outermost element, so it wears
      the stamp.
    */
    return <Row {...annotation}>{children}</Row>;
  }

  return (
    <table
      {...annotation}
      role="presentation"
      width="100%"
      cellPadding={0}
      cellSpacing={0}
      style={{ borderCollapse: "collapse" }}
    >
      <tbody>
        <tr>
          <td
            style={{
              ...blockPaddingStyle(resolvedStyles),
              ...(backgroundColor === undefined ? {} : { backgroundColor }),
              ...backgroundImageStyle(resolvedStyles),
            }}
          >
            {row}
          </td>
        </tr>
      </tbody>
    </table>
  );
}
