/*
  Where tilted layers are. A selection is a frame with one middle, size and
  angle, for one layer or many.
*/

export interface PlacedBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface LayersFrame {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  rotation: number;
}

export interface Point {
  x: number;
  y: number;
}

export function rotatePoint({ x, y }: Point, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180;
  return { x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle) };
}

export function getCenter(box: PlacedBox): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export function getCorners(box: PlacedBox): Point[] {
  const center = getCenter(box);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([across, down]) => {
    const corner = rotatePoint({ x: (across! * box.width) / 2, y: (down! * box.height) / 2 }, box.rotation);
    return { x: center.x + corner.x, y: center.y + corner.y };
  });
}

/*
  Layers at the same angle share a frame at that angle. Mixed angles get a
  level one.
*/
export function getLayersFrame(layers: readonly PlacedBox[]): LayersFrame | null {
  const first = layers[0];
  if (first === undefined) {
    return null;
  }
  const rotation = layers.every((layer) => layer.rotation === first.rotation) ? first.rotation : 0;
  const points = layers.flatMap(getCorners).map((point) => rotatePoint(point, -rotation));
  const left = Math.min(...points.map(({ x }) => x));
  const right = Math.max(...points.map(({ x }) => x));
  const top = Math.min(...points.map(({ y }) => y));
  const bottom = Math.max(...points.map(({ y }) => y));
  const center = rotatePoint({ x: (left + right) / 2, y: (top + bottom) / 2 }, rotation);
  return { centerX: center.x, centerY: center.y, width: right - left, height: bottom - top, rotation };
}

export function toHalfTurn(degrees: number): number {
  const wrapped = ((((degrees + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : Math.round(wrapped * 10) / 10;
}

export function turnLayers<Layer extends PlacedBox>({ layers, frame, degrees }: { layers: readonly Layer[]; frame: LayersFrame; degrees: number }): Layer[] {
  return layers.map((layer) => {
    const center = getCenter(layer);
    const moved = rotatePoint({ x: center.x - frame.centerX, y: center.y - frame.centerY }, degrees);
    return {
      ...layer,
      rotation: toHalfTurn(layer.rotation + degrees),
      x: frame.centerX + moved.x - layer.width / 2,
      y: frame.centerY + moved.y - layer.height / 2,
    };
  });
}

/*
  Scales layers away from the side or corner that stays put. `anchor` is -1,
  0 or 1 on each side of the frame.
*/
export function scaleLayers<Layer extends PlacedBox>({
  layers,
  frame,
  scaleX,
  scaleY,
  anchor,
}: {
  layers: readonly Layer[];
  frame: LayersFrame;
  scaleX: number;
  scaleY: number;
  anchor: Point;
}): Layer[] {
  const fixed = { x: (anchor.x * frame.width) / 2, y: (anchor.y * frame.height) / 2 };
  return layers.map((layer) => {
    const center = getCenter(layer);
    const local = rotatePoint({ x: center.x - frame.centerX, y: center.y - frame.centerY }, -frame.rotation);
    const moved = rotatePoint({ x: fixed.x + (local.x - fixed.x) * scaleX, y: fixed.y + (local.y - fixed.y) * scaleY }, frame.rotation);
    const width = layer.width * scaleX;
    const height = layer.height * scaleY;
    return { ...layer, width, height, x: frame.centerX + moved.x - width / 2, y: frame.centerY + moved.y - height / 2 };
  });
}

export function isInside({ box, point }: { box: PlacedBox; point: Point }): boolean {
  const center = getCenter(box);
  const local = rotatePoint({ x: point.x - center.x, y: point.y - center.y }, -box.rotation);
  return Math.abs(local.x) <= box.width / 2 && Math.abs(local.y) <= box.height / 2;
}
