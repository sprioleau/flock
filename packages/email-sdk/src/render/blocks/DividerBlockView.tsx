import { Column, Hr, Row } from "react-email";
import type { DividerBlock } from "../../schema/blocks";
import type { ResolvedDividerStyles } from "../styles";
import { blockPaddingStyle, type BlockAnnotation } from "./shared";

export interface DividerBlockViewProps {
  block: DividerBlock;
  resolvedStyles: ResolvedDividerStyles;
  /*
    Analysis-only stamp carrying this block's id onto the outermost element.
    Empty (and therefore absent from the HTML) on every ordinary render —
    see BLOCK_ANNOTATION_ATTRIBUTE in ./shared.
  */
  annotation?: BlockAnnotation;
  /*
    The desktop width, in pixels, of the box this divider sits in (the
    content width less every enclosing padding). Lets a horizontal inset be
    drawn in proportion instead of in fixed pixels. Undefined renders the
    inset as plain padding.
  */
  availableWidth?: number;
}

/*
  Percentage of `total`, trimmed to four decimals so the markup stays short
  while a 600px desktop render lands on the same whole pixels.
*/
function percentOf(part: number, total: number): string {
  return `${Number(((part / total) * 100).toFixed(4))}%`;
}

/*
  divider → React Email <Hr>, drawn as a border-top of the resolved color.

  A HORIZONTAL INSET IS PROPORTIONAL. A short centered rule is a divider
  with large left and right padding — 180px each side is a typical footer
  hairline. Padding on a table cell never shrinks, so on a 375px phone that
  cell alone demanded 360px plus the section's own padding and pushed the
  whole email into a sideways scroll. The inset is drawn instead as three
  percentage-width cells (inset, line, inset) worked out from the desktop
  width, so at 600px every cell lands on exactly the pixels the padding gave
  it, and on a phone all three scale down together. Percentage cell widths
  are the one width every client, Outlook's Word engine included, honors.

  A divider with no horizontal padding renders exactly as it always has.
*/
export function DividerBlockView({ resolvedStyles, annotation = {}, availableWidth }: DividerBlockViewProps) {
  const { paddingLeft, paddingRight } = resolvedStyles;
  const line = (
    <Hr
      style={{
        borderTop: `${resolvedStyles.thickness}px solid ${resolvedStyles.color}`,
        margin: 0,
      }}
    />
  );
  const lineWidth = availableWidth === undefined ? 0 : availableWidth - paddingLeft - paddingRight;
  const isProportional = availableWidth !== undefined && paddingLeft + paddingRight > 0 && lineWidth > 0;

  if (!isProportional) {
    return (
      <Row {...annotation}>
        <Column style={blockPaddingStyle(resolvedStyles)}>{line}</Column>
      </Row>
    );
  }

  return (
    <Row {...annotation}>
      <Column style={{ ...blockPaddingStyle(resolvedStyles), paddingLeft: "0px", paddingRight: "0px" }}>
        <table role="presentation" width="100%" border={0} cellPadding={0} cellSpacing={0}>
          <tbody>
            <tr>
              {paddingLeft > 0 ? <td width={percentOf(paddingLeft, availableWidth)} /> : null}
              <td width={percentOf(lineWidth, availableWidth)}>{line}</td>
              {paddingRight > 0 ? <td width={percentOf(paddingRight, availableWidth)} /> : null}
            </tr>
          </tbody>
        </table>
      </Column>
    </Row>
  );
}
