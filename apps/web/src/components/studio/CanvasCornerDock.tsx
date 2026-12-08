"use client";

import { ClaimCanvasCta } from "./ClaimCanvasCta";
import { DemoBrandSwitcher } from "./demo-brands/DemoBrandSwitcher";

/*
  The canvas's bottom-left corner: the demo brand switcher, then "Claim this
  canvas" to its right. One row, one baseline, one height (both are h-12), so
  the two read as a single set of "about this canvas" controls instead of
  cards floating at unrelated offsets. Either may render nothing (an ordinary
  canvas has no demo brand; a claimed account has nothing to claim), and the
  row simply closes up.

  The row itself ignores the pointer so the canvas underneath stays
  draggable between and around the two controls.
*/
export function CanvasCornerDock({ lastEditedAtMs }: { lastEditedAtMs?: number }) {
  return (
    <div className="pointer-events-none absolute bottom-4 left-4 z-30 flex items-center gap-2 *:pointer-events-auto">
      <DemoBrandSwitcher />
      <ClaimCanvasCta lastEditedAtMs={lastEditedAtMs} />
    </div>
  );
}
