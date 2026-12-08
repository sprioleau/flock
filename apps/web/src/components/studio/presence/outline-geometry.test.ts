import { describe, expect, it } from "vitest";
import { getClampedOutlineRect } from "./outline-geometry";

const email = { left: 100, top: 50, right: 700, bottom: 1250 };

describe("agent block outline", () => {
  it("sits a few pixels outside a block that has room around it", () => {
    expect(
      getClampedOutlineRect({
        block: { left: 200, top: 300, right: 500, bottom: 400 },
        bounds: email,
        outset: 4,
      }),
    ).toEqual({ left: 196, top: 296, right: 504, bottom: 404 });
  });

  it("stays inside the email on every side of a full-width block", () => {
    expect(
      getClampedOutlineRect({
        block: { left: 100, top: 50, right: 700, bottom: 200 },
        bounds: email,
        outset: 4,
      }),
    ).toEqual({ left: 100, top: 50, right: 700, bottom: 204 });
  });
});
