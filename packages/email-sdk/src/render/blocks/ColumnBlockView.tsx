import type { CSSProperties, ReactNode } from "react";
import { Column } from "react-email";
import type { ColumnBlock } from "../../schema/blocks";
import { mobileColumnClass, type MobileColumnRole } from "../mobile";
import { boxSurfaceStyle, type ResolvedColumnStyles } from "../styles";
import { BadgedContent, withVerticalGaps } from "./box";
import { blockPaddingStyle, type BlockAnnotation } from "./shared";

export interface ColumnBlockViewProps {
  block: ColumnBlock;
  resolvedStyles: ResolvedColumnStyles;
  children?: ReactNode;
  /*
    Analysis-only stamp carrying this block's id onto the outermost element.
    Empty (and therefore absent from the HTML) on every ordinary render —
    see BLOCK_ANNOTATION_ATTRIBUTE in ./shared.
  */
  annotation?: BlockAnnotation;
  /*
    Set only when the row this column sits in stacks on phones (see
    ../mobile): the column then carries the class the head's phone rule keys
    on. Unset, its markup is exactly what it always was.
  */
  mobileRole?: MobileColumnRole;
}

/*
  The cell's width: fixed pixels (with the width attribute Outlook reads),
  "fit" (a 1% cell that will not wrap, so it shrinks to its content), a
  share of the row, or nothing for an equal share.
*/
function columnWidth({ width, widthPercent }: ResolvedColumnStyles): { attribute: number | undefined; style: CSSProperties } {
  if (typeof width === "number") {
    return { attribute: width, style: { width: `${width}px` } };
  }
  if (width === "fit") {
    return { attribute: undefined, style: { width: "1%", whiteSpace: "nowrap" } };
  }
  return { attribute: undefined, style: widthPercent === undefined ? {} : { width: `${widthPercent}%` } };
}

/*
  column → React Email <Column> (a td). Width omitted = equal share of the row.

  The box style sits on this cell. With a badge the padding moves to an
  inner cell, so an edge badge can sit flush on the box's edge (see ./box).
*/
export function ColumnBlockView({ resolvedStyles, children, annotation = {}, mobileRole }: ColumnBlockViewProps) {
  const { attribute: widthAttribute, style: widthStyle } = columnWidth(resolvedStyles);
  const paddingStyle = blockPaddingStyle(resolvedStyles);
  const hasBadge = resolvedStyles.badge !== undefined;
  return (
    <Column
      {...annotation}
      {...(mobileRole === undefined ? {} : { className: mobileColumnClass(mobileRole) })}
      {...(widthAttribute === undefined ? {} : { width: widthAttribute })}
      style={{
        ...widthStyle,
        verticalAlign: resolvedStyles.verticalAlign,
        ...boxSurfaceStyle(resolvedStyles),
        ...(hasBadge ? {} : paddingStyle),
      }}
    >
      <BadgedContent box={resolvedStyles} paddingStyle={paddingStyle}>
        {withVerticalGaps(children, resolvedStyles.gap)}
      </BadgedContent>
    </Column>
  );
}
