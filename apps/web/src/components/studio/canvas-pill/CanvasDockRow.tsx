import type { CSSProperties, ReactNode, Ref } from "react";
import { CANVAS_DOCK_OFFSET_PX } from "./CanvasPill";
import type { DockInsets } from "./dock-sheet-insets";

/*
  The dock's layout, separate from its data so the arrangement itself (one
  row, left and right groups, the offer above the right group) is testable
  without a canvas.
*/
export function CanvasDockRow({
  rowRef,
  insets,
  leading,
  above,
  trailing,
}: {
  rowRef?: Ref<HTMLDivElement>;
  insets: DockInsets;
  leading: ReactNode;
  above?: ReactNode;
  trailing: ReactNode;
}) {
  const style: CSSProperties = {
    left: CANVAS_DOCK_OFFSET_PX + insets.leftPx,
    right: CANVAS_DOCK_OFFSET_PX + insets.rightPx,
    bottom: CANVAS_DOCK_OFFSET_PX + insets.bottomPx,
  };
  return (
    /*
      wrap-reverse flips the cross axis, so `items-start` is what keeps both
      groups on the bottom edge of their line.
    */
    <div
      ref={rowRef}
      className="@container/dock absolute flex flex-wrap-reverse items-start gap-2 transition-[left,right,bottom] duration-200"
      style={style}
      data-testid="canvas-corner-dock"
    >
      <div
        className="flex min-w-0 items-center gap-2 *:pointer-events-auto"
        data-testid="canvas-dock-leading"
      >
        {leading}
      </div>
      <div
        className="ml-auto flex max-w-full shrink-0 flex-col items-end gap-2"
        data-testid="canvas-dock-trailing"
      >
        {above !== undefined ? <div className="max-w-full empty:hidden *:pointer-events-auto">{above}</div> : null}
        <div className="flex items-center gap-2 *:pointer-events-auto">{trailing}</div>
      </div>
    </div>
  );
}
