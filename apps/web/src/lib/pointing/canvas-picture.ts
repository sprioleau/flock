import { toCanvas } from "html-to-image";
import { readCanvasFrames } from "@/lib/voice-references/canvas-targets";
import { intersect, type Rect } from "./blocks-in-area";
import { MAX_PICTURE_LENGTH } from "./pointed-context";

/*
  The picture that goes with a pointed area. Drawn from the page itself, so
  no screen sharing prompt: each section the box touches is drawn on its
  own, which keeps a long email quick, and laid onto one canvas.

  The canvas is zoomed with CSS. Sections are drawn at their real size, so
  the agent reads a sharp picture however far out the person is.
*/

const MAX_PICTURE_SIDE = 1024;
const EMPTY_PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export function encodePicture(canvas: HTMLCanvasElement): string | null {
  for (const quality of [0.82, 0.65, 0.45]) {
    const picture = canvas.toDataURL("image/jpeg", quality);
    if (picture.startsWith("data:image/jpeg") && picture.length <= MAX_PICTURE_LENGTH) {
      return picture;
    }
  }
  return null;
}

function drawSpot({ context, x, y }: { context: CanvasRenderingContext2D; x: number; y: number }) {
  context.beginPath();
  context.arc(x, y, 14, 0, Math.PI * 2);
  context.fillStyle = "rgba(239, 68, 68, 0.25)";
  context.fill();
  context.lineWidth = 6;
  context.strokeStyle = "#ffffff";
  context.stroke();
  context.lineWidth = 3;
  context.strokeStyle = "#ef4444";
  context.stroke();
}

/*
  `area` is in screen pixels, read before anything moves. `spot` marks
  where the pointer was.
*/
export async function drawCanvasArea({ documentId, area, spot }: { documentId: string; area: Rect; spot?: { x: number; y: number } }): Promise<string | null> {
  const frame = readCanvasFrames().find((candidate) => candidate.documentId === documentId);
  const sections = (frame?.blocks ?? [])
    .filter((block) => block.type === "section")
    .map(({ element }) => ({ element, rect: element.getBoundingClientRect() }))
    .filter(({ rect }) => intersect(rect, area) > 0);
  if (sections.length === 0) {
    return null;
  }
  const zoom = sections[0]!.rect.width / sections[0]!.element.offsetWidth || 1;
  const scale = Math.min(1.5, (MAX_PICTURE_SIDE * zoom) / Math.max(area.width, area.height)) / zoom;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  const context = canvas.getContext("2d");
  if (context === null) {
    return null;
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  const drawn = await Promise.all(
    sections.map(async ({ element, rect }) => ({
      rect,
      picture: await toCanvas(element, {
        pixelRatio: 1,
        skipAutoScale: true,
        skipFonts: true,
        imagePlaceholder: EMPTY_PIXEL,
      }).catch(() => null),
    })),
  );
  for (const { rect, picture } of drawn) {
    if (picture !== null) {
      context.drawImage(picture, (rect.left - area.left) * scale, (rect.top - area.top) * scale, rect.width * scale, rect.height * scale);
    }
  }
  if (spot !== undefined) {
    drawSpot({ context, x: (spot.x - area.left) * scale, y: (spot.y - area.top) * scale });
  }
  return drawn.every(({ picture }) => picture === null) ? null : encodePicture(canvas);
}
