import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PILL_OFFSET_LEFT_PX, PILL_OFFSET_TOP_PX } from "./pill-offset";

/*
  AgentPointer's tip and notch in its 56 unit box, drawn at 34px, and the
  pill's circle: 3px in, 18px wide, in a 24px tall pill.
*/
const NOTCH_FROM_TIP = { x: 26 - 8, y: 31 - 7 };
const CIRCLE_CENTER = { x: 3 + 18 / 2, y: 24 / 2 };

describe("the pill's place beside the pointer", () => {
  it("puts the avatar circle on the line from the tip through the notch", () => {
    const center = { x: PILL_OFFSET_LEFT_PX + CIRCLE_CENTER.x, y: PILL_OFFSET_TOP_PX + CIRCLE_CENTER.y };
    const lineY = (center.x * NOTCH_FROM_TIP.y) / NOTCH_FROM_TIP.x;
    expect(Math.abs(center.y - lineY)).toBeLessThan(0.5);
  });

  it("matches the stylesheet", () => {
    const css = readFileSync(new URL("./pointer-presence.css", import.meta.url), "utf8");
    const rule = /\.flock-persona-cursor__pill \{[^}]*\}/.exec(css)?.[0];
    expect(rule).toContain(`top: ${PILL_OFFSET_TOP_PX}px;`);
    expect(rule).toContain(`left: ${PILL_OFFSET_LEFT_PX}px;`);
  });
});
