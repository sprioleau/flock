/*
  Where the canvas menu opens. A pointer right-click carries its own point.
  Shift+F10 and the context-menu key fire the same event with no pointer
  (detail 0 and a 0,0 or element-origin point), so the menu opens near the
  top-left of the canvas instead of wherever the mouse happens to be.
*/
export function getCanvasMenuAnchorPoint({
  clientX,
  clientY,
  isFromKeyboard,
  canvasRect,
}: {
  clientX: number;
  clientY: number;
  isFromKeyboard: boolean;
  canvasRect: { left: number; top: number; width: number; height: number };
}): { x: number; y: number } {
  if (!isFromKeyboard) {
    return { x: clientX, y: clientY };
  }
  const insetPx = 24;
  return {
    x: canvasRect.left + Math.min(insetPx, canvasRect.width / 2),
    y: canvasRect.top + Math.min(insetPx, canvasRect.height / 2),
  };
}

/*
  A contextmenu event from the keyboard: browsers report it with no click
  count, and pointer-generated ones always carry at least one. A 0,0 point is
  the older keyboard signature.
*/
export function getIsKeyboardContextMenu(event: {
  detail: number;
  clientX: number;
  clientY: number;
  pointerType?: string;
}): boolean {
  if (event.pointerType === "mouse" || event.pointerType === "pen" || event.pointerType === "touch") {
    return false;
  }
  return event.detail === 0 && ((event.clientX === 0 && event.clientY === 0) || event.pointerType === "");
}
