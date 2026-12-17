import type { ReactNode } from "react";
import { Column } from "react-email";
import type { ColumnBlock } from "../../schema/blocks";
import { mobileColumnClass, type MobileColumnRole } from "../mobile";
import { backgroundImageStyle, type ResolvedColumnStyles } from "../styles";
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
  column → React Email <Column> (a td). Width omitted = equal share of the row.
*/
export function ColumnBlockView({ resolvedStyles, children, annotation = {}, mobileRole }: ColumnBlockViewProps) {
  return (
    <Column
      {...annotation}
      {...(mobileRole === undefined ? {} : { className: mobileColumnClass(mobileRole) })}
      style={{
        ...(resolvedStyles.widthPercent !== undefined
          ? { width: `${resolvedStyles.widthPercent}%` }
          : {}),
        verticalAlign: resolvedStyles.verticalAlign,
        ...(resolvedStyles.backgroundColor !== undefined
          ? { backgroundColor: resolvedStyles.backgroundColor }
          : {}),
        ...(resolvedStyles.borderRadius !== undefined && resolvedStyles.borderRadius > 0
          ? { borderRadius: `${resolvedStyles.borderRadius}px` }
          : {}),
        ...(resolvedStyles.borderSize !== undefined && resolvedStyles.borderSize > 0 && resolvedStyles.borderColor !== undefined
          ? { border: `${resolvedStyles.borderSize}px solid ${resolvedStyles.borderColor}` }
          : {}),
        ...backgroundImageStyle(resolvedStyles),
        ...blockPaddingStyle(resolvedStyles),
      }}
    >
      {children}
    </Column>
  );
}
