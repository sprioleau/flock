import { Children, type CSSProperties, type ReactNode } from "react";
import { getHasBoxBorder, type ResolvedBadge, type ResolvedBoxStyles } from "../styles";

/*
  Shared pieces of the box rendering rows and columns use: the badge and
  the spacer cells that make gaps. Tables, cells and inline styles only.
*/

/*
  Space between an inside badge and the content it sits above or below.
*/
const INSIDE_BADGE_GAP_PX = 8;

/*
  The corner of an edge badge that faces into the box is rounded a little,
  never more than the box's own corner.
*/
const EDGE_BADGE_INNER_RADIUS_PX = 6;

type BadgeEdge = "top" | "bottom";
type BadgeSide = "left" | "center" | "right";

function splitPosition(position: ResolvedBadge["position"]): { edge: BadgeEdge; side: BadgeSide } {
  const [edge, side] = position.split("-") as [BadgeEdge, BadgeSide];
  return { edge, side };
}

export function getBadgeEdge(badge: ResolvedBadge): BadgeEdge {
  return splitPosition(badge.position).edge;
}

/*
  Corner radii for a badge flush on the box's edge. The corner it shares
  with the box follows the box's radius (inside the border); the corners
  that face into the box get a small radius.
*/
function edgeBadgeCorners({ badge, box }: { badge: ResolvedBadge; box: ResolvedBoxStyles }): CSSProperties {
  const outerRadius = Math.max(0, (box.borderRadius ?? 0) - (getHasBoxBorder(box) ? (box.borderSize ?? 0) : 0));
  const innerRadius = Math.min(outerRadius, EDGE_BADGE_INNER_RADIUS_PX);
  const { edge, side } = splitPosition(badge.position);
  const corners: Record<"TopLeft" | "TopRight" | "BottomLeft" | "BottomRight", number> = {
    TopLeft: 0,
    TopRight: 0,
    BottomLeft: 0,
    BottomRight: 0,
  };
  const opposite = edge === "top" ? "Bottom" : "Top";
  const own = edge === "top" ? "Top" : "Bottom";
  if (side === "left") {
    corners[`${own}Left`] = outerRadius;
    corners[`${opposite}Right`] = innerRadius;
  } else if (side === "right") {
    corners[`${own}Right`] = outerRadius;
    corners[`${opposite}Left`] = innerRadius;
  } else {
    corners[`${opposite}Left`] = innerRadius;
    corners[`${opposite}Right`] = innerRadius;
  }
  return Object.fromEntries(
    Object.entries(corners)
      .filter(([, radius]) => radius > 0)
      .map(([corner, radius]) => [`border${corner}Radius`, `${radius}px`]),
  );
}

/*
  A badge on its own full-width line, placed left, center or right. The
  label's table is aligned inside a cell of its own, so a left or right
  float never wraps the content around it.
*/
export function BoxBadge({ badge, box }: { badge: ResolvedBadge; box: ResolvedBoxStyles }) {
  const { edge, side } = splitPosition(badge.position);
  const isEdge = badge.attach === "edge";
  const lineStyle: CSSProperties = {
    textAlign: side,
    ...(isEdge ? {} : edge === "top" ? { paddingBottom: `${INSIDE_BADGE_GAP_PX}px` } : { paddingTop: `${INSIDE_BADGE_GAP_PX}px` }),
  };
  return (
    <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: "separate" }}>
      <tbody>
        <tr>
          <td align={side} style={lineStyle}>
            <table align={side} role="presentation" cellPadding={0} cellSpacing={0} style={{ borderCollapse: "separate" }}>
              <tbody>
                <tr>
                  <td
                    style={{
                      backgroundColor: badge.fill,
                      color: badge.textColor,
                      fontFamily: badge.fontFamily,
                      fontSize: `${badge.fontSize}px`,
                      fontWeight: badge.isBold ? 700 : 400,
                      lineHeight: `${badge.fontSize + 6}px`,
                      padding: `${Math.round(badge.fontSize * 0.3)}px ${Math.round(badge.fontSize * 0.8)}px`,
                      whiteSpace: "nowrap",
                      ...(isEdge ? edgeBadgeCorners({ badge, box }) : { borderRadius: "999px" }),
                    }}
                  >
                    {badge.text}
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  );
}

/*
  A box's padded content with its badge. An edge badge sits outside the
  padded cell, flush on the box's edge; an inside badge sits within the
  padding, above or below the content. `paddingStyle` is the box's padding.
*/
export function BadgedContent({
  box,
  paddingStyle,
  children,
}: {
  box: ResolvedBoxStyles;
  paddingStyle: CSSProperties;
  children: ReactNode;
}) {
  const { badge } = box;
  if (badge === undefined) {
    return <>{children}</>;
  }
  const edge = getBadgeEdge(badge);
  const isEdge = badge.attach === "edge";
  const badgeView = <BoxBadge badge={badge} box={box} />;
  return (
    <>
      {isEdge && edge === "top" ? badgeView : null}
      <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: "collapse" }}>
        <tbody>
          <tr>
            <td style={paddingStyle}>
              {!isEdge && edge === "top" ? badgeView : null}
              {children}
              {!isEdge && edge === "bottom" ? badgeView : null}
            </td>
          </tr>
        </tbody>
      </table>
      {isEdge && edge === "bottom" ? badgeView : null}
    </>
  );
}

/*
  Children with an empty spacer row of `gap` pixels between each pair.
  Unchanged when the gap is unset or 0.
*/
export function withVerticalGaps(children: ReactNode, gap: number | undefined): ReactNode {
  const items = Children.toArray(children);
  if (gap === undefined || gap <= 0 || items.length < 2) {
    return children;
  }
  return items.flatMap((item, index) =>
    index === 0
      ? [item]
      : [
          <table key={`gap-${index}`} role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: "collapse" }}>
            <tbody>
              <tr>
                <td style={{ height: `${gap}px`, lineHeight: `${gap}px`, fontSize: "0px" }}>{" "}</td>
              </tr>
            </tbody>
          </table>,
          item,
        ],
  );
}

/*
  Cells with an empty spacer cell of `gap` pixels between each pair, so the
  space is a table cell rather than a margin. `className` lets a row that
  stacks on phones hide the spacers there. Unchanged when the gap is unset
  or 0.
*/
export function withHorizontalGaps({
  cells,
  gap,
  className,
}: {
  cells: ReactNode;
  gap: number | undefined;
  className: string | undefined;
}): ReactNode {
  const items = Children.toArray(cells);
  if (gap === undefined || gap <= 0 || items.length < 2) {
    return cells;
  }
  return items.flatMap((item, index) =>
    index === 0
      ? [item]
      : [
          <td
            key={`gap-${index}`}
            width={gap}
            style={{ width: `${gap}px`, minWidth: `${gap}px`, fontSize: "0px", lineHeight: "0px" }}
            {...(className === undefined ? {} : { className })}
          >
            {" "}
          </td>,
          item,
        ],
  );
}
