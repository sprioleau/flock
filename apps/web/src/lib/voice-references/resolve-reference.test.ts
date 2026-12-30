import { describe, expect, it } from "vitest";
import { colorMatchesName, parseCssColor } from "./color-names";
import { findDwellTarget, type TrailSample } from "./pointer-trail";
import { resolveAll, type CanvasSnapshot, type ResolvedReference } from "./resolve-reference";
import { scanReferences } from "./scan-references";

const SNAPSHOT: CanvasSnapshot = {
  frames: [
    { documentId: "d1", name: "Bold" },
    { documentId: "d2", name: "Editorial" },
    { documentId: "d3", name: "Minimal" },
  ],
  sections: [
    {
      documentId: "d1",
      sectionId: "s1",
      background: "rgb(244, 239, 230)",
      headingColor: "rgb(31, 122, 77)",
      buttonColor: "rgb(31, 122, 77)",
      blockIdsByKind: { heading: "h1", image: "i1", button: "b1" },
    },
    {
      documentId: "d2",
      sectionId: "s2",
      background: "rgb(217, 232, 255)",
      headingColor: "rgb(30, 58, 138)",
      buttonColor: "rgb(30, 58, 138)",
      blockIdsByKind: { heading: "h2" },
    },
    {
      documentId: "d3",
      sectionId: "s3",
      background: "rgb(47, 111, 214)",
      headingColor: "rgb(255, 255, 255)",
      buttonColor: "rgb(255, 255, 255)",
      blockIdsByKind: { heading: "h3", image: "i3" },
    },
  ],
};

function trail(points: { time: number; target: TrailSample["target"] }[]): TrailSample[] {
  return points;
}

function run({
  text,
  samples = [],
  now = 1000,
  isListening = false,
  previous = new Map<string, ResolvedReference>(),
}: {
  text: string;
  samples?: TrailSample[];
  now?: number;
  isListening?: boolean;
  previous?: Map<string, ResolvedReference>;
}) {
  const matches = scanReferences({ text });
  const resolved = resolveAll({ text, matches, previous, trail: samples, now, isListening, snapshot: SNAPSHOT });
  return matches.map((match) => resolved.get(match.key) as ResolvedReference);
}

describe("pointer references", () => {
  const overImage = { documentId: "d1", sectionId: "s1", blockId: "i1", blockType: "image" };
  const overText = { documentId: "d2", sectionId: "s2", blockId: "t2", blockType: "text" };

  it("binds a bare 'this' over an image to the image", () => {
    const [reference] = run({ text: "remix this", samples: trail([{ time: 900, target: overImage }]) });
    expect(reference).toMatchObject({ status: "resolved", target: { documentId: "d1", blockId: "i1", level: "block" } });
  });

  it("binds a bare 'this' over text to its section", () => {
    const [reference] = run({ text: "remix this", samples: trail([{ time: 900, target: overText }]) });
    expect(reference.target).toEqual({ documentId: "d2", blockId: "s2", level: "section" });
  });

  it("honours the noun's level over what is under the pointer", () => {
    const [section] = run({ text: "copy this section", samples: trail([{ time: 900, target: overImage }]) });
    expect(section.target).toEqual({ documentId: "d1", blockId: "s1", level: "section" });
    const [draft] = run({ text: "copy this email", samples: trail([{ time: 900, target: overImage }]) });
    expect(draft.target).toEqual({ documentId: "d1", level: "draft" });
  });

  it("finds the named block kind inside the pointed-at section", () => {
    const [reference] = run({ text: "change this heading", samples: trail([{ time: 900, target: overImage }]) });
    expect(reference.target).toEqual({ documentId: "d1", blockId: "h1", level: "block" });
  });

  it("uses the target dwelled on longest, not the latest sample", () => {
    const samples = trail([
      { time: 500, target: overText },
      { time: 550, target: overText },
      { time: 600, target: overText },
      { time: 650, target: overImage },
    ]);
    expect(findDwellTarget({ samples, now: 700, level: "section" })?.target.sectionId).toBe("s2");
  });

  it("falls back to an older sample as a guess", () => {
    const [reference] = run({ text: "use this", samples: trail([{ time: 0, target: overText }]), now: 5000 });
    expect(reference.status).toBe("guess");
  });

  it("reports nothing under the pointer as unresolved", () => {
    const [reference] = run({ text: "use this" });
    expect(reference.status).toBe("unresolved");
  });

  it("keeps an earlier binding when the pointer moves on", () => {
    const first = run({ text: "copy this", samples: trail([{ time: 900, target: overImage }]) });
    const previous = new Map(first.map((reference) => [reference.key, reference]));
    const [again] = run({ text: "copy this", samples: trail([{ time: 1900, target: overText }]), now: 2000, previous });
    expect(again.target?.blockId).toBe("i1");
  });
});

describe("spatial references", () => {
  it("counts drafts in view from the left", () => {
    const [third] = run({ text: "use the third one" });
    expect(third.target).toEqual({ documentId: "d3", level: "draft" });
    const [last] = run({ text: "the last draft" });
    expect(last.target?.documentId).toBe("d3");
  });

  it("explains an ordinal past the drafts in view", () => {
    const [reference] = run({ text: "the fifth one" });
    expect(reference).toMatchObject({ status: "unresolved", reason: "Only 3 drafts are in view" });
  });

  it("guesses from the whole canvas when zoom leaves fewer drafts in view", () => {
    const matches = scanReferences({ text: "use the third one" });
    const resolved = resolveAll({
      text: "use the third one",
      matches,
      previous: new Map(),
      trail: [],
      now: 0,
      isListening: false,
      snapshot: { ...SNAPSHOT, frames: SNAPSHOT.frames.slice(0, 1), allFrames: SNAPSHOT.frames },
    });
    expect(resolved.get(matches[0].key)).toMatchObject({ status: "guess", target: { documentId: "d3" } });
  });

  it("reads 'on the right' relative to the thing just mentioned", () => {
    const references = run({ text: "make the first one look like the one on the right" });
    expect(references[1].target?.documentId).toBe("d2");
  });

  it("reads 'on the right' relative to the pointer when nothing was mentioned", () => {
    const [reference] = run({
      text: "copy the one on the right",
      samples: trail([{ time: 900, target: { documentId: "d2" } }]),
    });
    expect(reference.target?.documentId).toBe("d3");
  });

  it("resolves 'it' to the last section rather than a draft", () => {
    const references = run({
      text: "use this from the third one and remix it",
      samples: trail([{ time: 900, target: { documentId: "d1", sectionId: "s1", blockId: "t1", blockType: "text" } }]),
    });
    expect(references.at(-1)?.target).toEqual({ documentId: "d1", blockId: "s1", level: "section" });
  });
});

describe("looks references", () => {
  it("asks when two sections match", () => {
    const [reference] = run({ text: "put the blue one below this" });
    expect(reference.status).toBe("ambiguous");
    expect(reference.candidates.map((candidate) => candidate.blockId)).toEqual(["s2", "s3"]);
  });

  it("narrows by a following scope", () => {
    const [reference] = run({ text: "use the section with the blue background from the third email" });
    expect(reference).toMatchObject({ status: "resolved", target: { blockId: "s3" } });
  });

  it("waits while still listening in case a scope follows", () => {
    const [reference] = run({ text: "use the blue section", isListening: true });
    expect(reference.status).toBe("pending");
  });

  it("finds a colour on an inner fill, not only the section background", () => {
    const matches = scanReferences({ text: "the green one" });
    const snapshot: CanvasSnapshot = {
      frames: SNAPSHOT.frames,
      sections: [
        { ...SNAPSHOT.sections[1], fills: [{ color: "rgb(46, 125, 50)", share: 0.6 }] },
        { ...SNAPSHOT.sections[2], fills: [{ color: "rgb(46, 125, 50)", share: 0.05 }] },
      ],
    };
    const resolved = resolveAll({
      text: "the green one",
      matches,
      previous: new Map(),
      trail: [],
      now: 0,
      isListening: false,
      snapshot,
    });
    expect(resolved.get(matches[0].key)?.target?.blockId).toBe("s2");
  });

  it("uses the right article in its question", () => {
    const [reference] = run({ text: "the orange button" });
    expect(reference.reason).toMatch(/^Nothing in view has an orange button/);
  });

  it("maps a heading colour to the draft for 'the one with the green heading'", () => {
    const [reference] = run({ text: "the one with the green heading" });
    expect(reference.target).toEqual({ documentId: "d1", level: "draft" });
  });
});

describe("colour names", () => {
  it("parses computed colours", () => {
    expect(parseCssColor("rgba(0, 0, 0, 0)")?.alpha).toBe(0);
    expect(parseCssColor("#2f6fd6")?.hue).toBeCloseTo(217, 0);
  });

  it("matches hue bands and lightness rules", () => {
    expect(colorMatchesName({ color: "rgb(47, 111, 214)", name: "blue" })).toBe(true);
    expect(colorMatchesName({ color: "rgb(217, 232, 255)", name: "blue" })).toBe(true);
    expect(colorMatchesName({ color: "rgb(31, 122, 77)", name: "green" })).toBe(true);
    expect(colorMatchesName({ color: "rgb(17, 17, 17)", name: "black" })).toBe(true);
    expect(colorMatchesName({ color: "rgb(244, 239, 230)", name: "blue" })).toBe(false);
    expect(colorMatchesName({ color: "#1f6f5c", name: "green" })).toBe(true);
    expect(colorMatchesName({ color: "#1f6f5c", name: "teal" })).toBe(true);
    expect(colorMatchesName({ color: "rgba(47, 111, 214, 0)", name: "blue" })).toBe(false);
  });
});
