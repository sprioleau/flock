import { describe, expect, it } from "vitest";
import { breakLabel, fitSize, groupItems, matchSizes, stretchCopy, type PlacedItem } from "./layout";
import type { PictureItem } from "./reading";

function placed({ box: [left, top, right, bottom], ...item }: { box: [number, number, number, number] } & Partial<Omit<PictureItem, "box">>): PlacedItem {
  return {
    left, top, right, bottom,
    item: { kind: "text", box: { x: 0, y: 0, width: 1, height: 1 }, column: 0, words: "", keptBecause: null, color: null, fill: null, size: 16, isBold: false, align: "left", radius: 0, font: "sans", webFont: null, description: "", ...item },
  };
}

const shape = (items: PlacedItem[]) => groupItems(items).map((group) => (group.kind === "single" ? group.placed.item.words : group.columns.map((column) => column.map(({ item }) => item.words))));

describe("groupItems", () => {
  it("puts items side by side when their boxes are, whatever column was named", () => {
    expect(
      shape([
        placed({ words: "intro", box: [50, 0, 550, 40] }),
        placed({ words: "photo", box: [0, 60, 290, 300] }),
        placed({ words: "name", box: [300, 80, 500, 110] }),
        placed({ words: "price", box: [300, 130, 400, 150] }),
      ]),
    ).toEqual(["intro", [["photo"], ["name", "price"]]]);
  });

  it("keeps what is under a photo in the photo's column", () => {
    expect(
      shape([
        placed({ words: "left", box: [30, 0, 290, 200] }),
        placed({ words: "right", box: [310, 0, 570, 200] }),
        placed({ words: "Latte", box: [30, 210, 130, 230] }),
        placed({ words: "$40", box: [260, 210, 290, 230] }),
        placed({ words: "Mocha", box: [310, 210, 400, 230] }),
      ]),
    ).toEqual([[["left", "Latte", "$40"], ["right", "Mocha"]]]);
  });
});

describe("sizes", () => {
  it("shrinks a line that could not have fit its box", () => {
    expect(fitSize(placed({ words: "Every glass also sells on its own.", size: 18, box: [30, 0, 257, 20] })).item.size).toBe(14);
    expect(fitSize(placed({ words: "FLUR", size: 42, box: [30, 0, 120, 40] })).item.size).toBe(42);
  });

  it("leaves long copy that must have wrapped alone", () => {
    expect(fitSize(placed({ words: "Cross everyone off in one order", kind: "heading", size: 52, box: [70, 0, 528, 84] })).item.size).toBe(52);
  });

  it("makes room for copy whose box came back too short, up to the next item", () => {
    const copy = placed({ words: "one\ntwo\nthree\nfour", size: 20, box: [40, 0, 500, 50] });
    expect(stretchCopy({ items: [copy], height: 400 })[0]?.bottom).toBe(120);
    expect(stretchCopy({ items: [copy, placed({ words: "next", box: [40, 90, 200, 110] })], height: 400 })[0]?.bottom).toBe(90);
  });

  it("breaks a label that was set on two lines", () => {
    expect(breakLabel({ words: "For the friend who is always cold", size: 17, room: 220 })).toBe("For the friend who\nis always cold");
    expect(breakLabel({ words: "30% OFF", size: 17, room: 80 })).toBe("30% OFF");
  });

  it("sets capitals that were read too small at the size their box shows", () => {
    const getSizes = (words: string) => matchSizes([[placed({ kind: "heading", words, size: 75, box: [80, 0, 520, 88] })]])[0]?.map(({ item }) => item.size);
    expect(getSizes("30% OFF")).toEqual([95]);
    expect(getSizes("Hello you")).toEqual([75]);
  });

  it("keeps lines that were read at one size at one size", () => {
    const name = placed({ words: "Iced Coffee Glasses", size: 20, box: [0, 0, 130, 20] });
    const price = placed({ words: "$45", size: 20, box: [200, 0, 240, 20] });
    const [sizes] = matchSizes([[name, price]]).map((items) => items.map(({ item }) => item.size));
    expect(sizes?.[0]).toBe(sizes?.[1]);
  });
});
