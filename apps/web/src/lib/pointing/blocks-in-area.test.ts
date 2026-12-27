import { describe, expect, it } from "vitest";
import { pickBlocksInArea, type AreaBlock } from "./blocks-in-area";

/*
  One section of three stacked blocks, then one with a single picture.
*/
const BLOCKS: AreaBlock[] = [
  { id: "sec_hero", type: "section", rect: { left: 0, top: 0, width: 600, height: 300 } },
  { id: "txt_title", type: "text", rect: { left: 40, top: 40, width: 520, height: 80 } },
  { id: "txt_body", type: "text", rect: { left: 40, top: 130, width: 520, height: 60 } },
  { id: "btn_go", type: "button", rect: { left: 40, top: 210, width: 520, height: 50 } },
  { id: "sec_photo", type: "section", rect: { left: 0, top: 300, width: 600, height: 400 } },
  { id: "img_photo", type: "image", rect: { left: 40, top: 320, width: 520, height: 360 } },
];

describe("pickBlocksInArea", () => {
  it("takes the blocks a loose box mostly covers and leaves the ones it grazes", () => {
    expect(pickBlocksInArea({ blocks: BLOCKS, area: { left: 60, top: 50, width: 420, height: 145 } })).toEqual(["txt_title", "txt_body"]);
  });

  it("names the section when everything in it is picked", () => {
    expect(pickBlocksInArea({ blocks: BLOCKS, area: { left: 10, top: 10, width: 580, height: 280 } })).toEqual(["sec_hero"]);
  });

  it("keeps the picture itself when it is alone in its section", () => {
    expect(pickBlocksInArea({ blocks: BLOCKS, area: { left: 10, top: 310, width: 580, height: 380 } })).toEqual(["img_photo"]);
  });

  it("finds the block around a small box drawn inside it", () => {
    expect(pickBlocksInArea({ blocks: BLOCKS, area: { left: 200, top: 400, width: 60, height: 40 } })).toEqual(["img_photo"]);
  });

  it("falls back to the section for its empty space", () => {
    expect(pickBlocksInArea({ blocks: BLOCKS, area: { left: 100, top: 4, width: 200, height: 30 } })).toEqual(["sec_hero"]);
  });

  it("picks nothing off the email", () => {
    expect(pickBlocksInArea({ blocks: BLOCKS, area: { left: 900, top: 0, width: 50, height: 50 } })).toEqual([]);
  });
});
