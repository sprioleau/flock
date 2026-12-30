import type { LayerShape } from "@flock/email-sdk";

/*
  Each outline as SVG path data in a width by height box. An arrow and a line
  are strokes, so they take their color from the fill and have no inside.
*/

export const LAYER_SHAPE_LABELS: Record<LayerShape, string> = {
  box: "Box",
  ellipse: "Circle",
  heart: "Heart",
  star: "Star",
  burst: "Burst",
  arch: "Arch",
  dip: "Dip",
  wave: "Wave",
  tape: "Tape",
  arrow: "Arrow",
  line: "Line",
};

export function isOpenShape(shape: LayerShape): boolean {
  return shape === "arrow" || shape === "line";
}

function toPath(parts: (string | number)[]): string {
  return parts.map((part) => (typeof part === "number" ? String(Math.round(part * 100) / 100) : part)).join(" ");
}

function spikes({ points, inner, w, h }: { points: number; inner: number; w: number; h: number }): string {
  const parts: (string | number)[] = [];
  for (let index = 0; index < points * 2; index += 1) {
    const angle = -Math.PI / 2 + (index * Math.PI) / points;
    const reach = index % 2 === 0 ? 0.5 : inner;
    parts.push(index === 0 ? "M" : "L", w * (0.5 + reach * Math.cos(angle)), h * (0.5 + reach * Math.sin(angle)));
  }
  return toPath([...parts, "Z"]);
}

const TAPE_TEETH = 4;

export function buildShapePath({ shape, width: w, height: h, radius = 0, strokeWidth = 4 }: { shape: LayerShape; width: number; height: number; radius?: number; strokeWidth?: number }): string {
  switch (shape) {
    case "box": {
      const r = Math.min(radius, w / 2, h / 2);
      return r === 0
        ? toPath(["M", 0, 0, "H", w, "V", h, "H", 0, "Z"])
        : toPath(["M", r, 0, "H", w - r, "A", r, r, 0, 0, 1, w, r, "V", h - r, "A", r, r, 0, 0, 1, w - r, h, "H", r, "A", r, r, 0, 0, 1, 0, h - r, "V", r, "A", r, r, 0, 0, 1, r, 0, "Z"]);
    }
    case "ellipse":
      return toPath(["M", 0, h / 2, "A", w / 2, h / 2, 0, 1, 1, w, h / 2, "A", w / 2, h / 2, 0, 1, 1, 0, h / 2, "Z"]);
    case "heart":
      return toPath([
        ...["M", w * 0.5, h * 0.97, "C", w * 0.1, h * 0.68, 0, h * 0.5, 0, h * 0.3, "C", 0, h * 0.02, w * 0.37, h * -0.07, w * 0.5, h * 0.22],
        ...["C", w * 0.63, h * -0.07, w, h * 0.02, w, h * 0.3, "C", w, h * 0.5, w * 0.9, h * 0.68, w * 0.5, h * 0.97, "Z"],
      ]);
    case "star":
      return spikes({ points: 5, inner: 0.22, w, h });
    case "burst":
      return spikes({ points: 16, inner: 0.42, w, h });
    case "arch":
      return toPath(["M", 0, h, "Q", w / 2, -h, w, h, "Z"]);
    case "dip":
      return toPath(["M", 0, 0, "Q", w / 2, h * 2, w, 0, "Z"]);
    case "wave":
      return toPath(["M", 0, h * 0.5, "C", w * 0.17, h * -0.17, w * 0.33, h * -0.17, w * 0.5, h * 0.5, "C", w * 0.67, h * 1.17, w * 0.83, h * 1.17, w, h * 0.5, "V", h, "H", 0, "Z"]);
    case "tape": {
      const steps = TAPE_TEETH * 2;
      const right = Array.from({ length: steps }, (_, index) => ["L", w - (index % 2 === 0 ? h * 0.1 : 0), (h * (index + 1)) / steps]).flat();
      const left = Array.from({ length: steps - 1 }, (_, index) => ["L", index % 2 === 0 ? h * 0.1 : 0, (h * (steps - 1 - index)) / steps]).flat();
      return toPath(["M", 0, 0, "L", w, 0, ...right, "L", 0, h, ...left, "Z"]);
    }
    case "line":
      return toPath(["M", 0, h / 2, "L", w, h / 2]);
    case "arrow": {
      /*
        Bends from the top right down to a head at the lower left.
      */
      const head = strokeWidth * 3.6;
      return toPath([
        ...["M", w, 0, "Q", w * 0.82, h * 0.92, strokeWidth, h - head],
        ...["M", head * 1.15, h - head * 1.9, "L", strokeWidth, h - head, "L", head * 1.35, h - strokeWidth * 0.7],
      ]);
    }
  }
}
