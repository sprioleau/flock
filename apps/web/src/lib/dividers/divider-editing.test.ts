import {
  applyOperation,
  createSampleDocument,
  type EmailDocument,
  type Operation,
  type SectionBlock,
} from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import {
  buildApplyStyleEverywhereOps,
  buildCanvasInsertDividerOperation,
  findDividerSeam,
  buildWriteDividerOps,
  getDividableSeamIds,
  getDividerPhotoSide,
  matchDividerToSeam,
  withCutsInto,
  pickNewDividerStyle,
} from "./divider-editing";

function apply(doc: EmailDocument, op: Operation | null): EmailDocument {
  if (op === null) throw new Error("no op");
  const result = applyOperation(doc, op);
  if (!result.isOk) throw new Error("op failed");
  return result.doc;
}

function createBandedDocument(): EmailDocument {
  const doc = createSampleDocument();
  const middle = doc.sec_c3d4 as SectionBlock;
  doc.sec_c3d4 = { ...middle, properties: { ...middle.properties, innerBackgroundColor: "#c8102e" } };
  return doc;
}

describe("divider editing", () => {
  it("cuts into a photo neighbor, keeps the cut when styles are copied and drops it when the photo goes", () => {
    let doc = createBandedDocument();
    const first = doc.sec_a1b2 as SectionBlock;
    doc.sec_a1b2 = { ...first, properties: { ...first.properties, backgroundImageUrl: "https://example.com/a.jpg" } };
    doc = apply(doc, buildCanvasInsertDividerOperation({ doc, afterSectionId: "sec_a1b2" }));
    const seam = findDividerSeam(doc, doc.root!.childrenIds[1] as string)!;
    const spec = seam.image.properties.divider!;
    expect(spec.cutsInto).toBe("above");
    expect(getDividerPhotoSide(doc, seam)).toBe("above");

    /*
      Turning the cut off moves the section's fallback back to the bottom color.
    */
    const offOps = buildWriteDividerOps({ seam, spec: withCutsInto(spec, undefined) });
    expect(offOps[1]).toMatchObject({ properties: { innerBackgroundColor: spec.bottomColor } });

    doc = apply(doc, buildCanvasInsertDividerOperation({ doc, afterSectionId: "sec_c3d4" }));
    const second = findDividerSeam(doc, doc.root!.childrenIds[3] as string)!;
    const source = { ...second.image.properties.divider!, shape: "curve" as const, roundness: 80 };
    for (const op of buildApplyStyleEverywhereOps({ doc, sourceImageId: second.image.id, spec: source })) {
      doc = apply(doc, op);
    }
    const copied = findDividerSeam(doc, seam.section.id)!;
    expect(copied.image.properties.divider).toMatchObject({ shape: "curve", roundness: 80, cutsInto: "above" });

    const withoutPhoto = { ...doc, sec_a1b2: first };
    expect(matchDividerToSeam(withoutPhoto, findDividerSeam(withoutPhoto, seam.section.id)!)).not.toHaveProperty("cutsInto");
  });

  it("adds a second divider in the style of the first and offers no seam next to a divider", () => {
    let doc = createBandedDocument();
    doc = apply(doc, buildCanvasInsertDividerOperation({ doc, afterSectionId: "sec_a1b2" }));
    const first = findDividerSeam(doc, (doc.root!.childrenIds[1] as string))!;
    doc = apply(doc, {
      name: "updateBlockProperties",
      blockId: first.image.id,
      properties: { divider: { ...first.image.properties.divider!, shape: "wave", direction: "up", count: 5 } },
    });
    expect(pickNewDividerStyle(doc)).toMatchObject({ shape: "wave", direction: "up", count: 5 });

    /*
      header | divider | red band | footer: only the band → footer seam is open.
    */
    expect([...getDividableSeamIds(doc)]).toEqual(["sec_c3d4"]);
    doc = apply(doc, buildCanvasInsertDividerOperation({ doc, afterSectionId: "sec_c3d4" }));
    const second = findDividerSeam(doc, doc.root!.childrenIds[3] as string)!;
    expect(second.image.properties.divider).toMatchObject({ shape: "wave", direction: "up", topColor: "#c8102e" });
  });

  it("copies one divider's style to the others but keeps each one's colors", () => {
    let doc = createBandedDocument();
    doc = apply(doc, buildCanvasInsertDividerOperation({ doc, afterSectionId: "sec_a1b2" }));
    doc = apply(doc, buildCanvasInsertDividerOperation({ doc, afterSectionId: "sec_c3d4" }));
    const [top, bottom] = [doc.root!.childrenIds[1]!, doc.root!.childrenIds[3]!].map((id) => findDividerSeam(doc, id)!);
    const source = { ...top!.image.properties.divider!, shape: "zigzag" as const, count: 12, depth: 18 };
    for (const op of buildApplyStyleEverywhereOps({ doc, sourceImageId: top!.image.id, spec: source })) {
      doc = apply(doc, op);
    }
    const updated = findDividerSeam(doc, bottom!.section.id)!.image.properties.divider!;
    expect(updated).toMatchObject({ shape: "zigzag", count: 12, depth: 18 });
    expect([updated.topColor, updated.bottomColor]).toEqual([
      bottom!.image.properties.divider!.topColor,
      bottom!.image.properties.divider!.bottomColor,
    ]);
  });
});
