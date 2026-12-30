import { describe, expect, test } from "vitest";
import { applyOperations, generateBlockId, type BlockType, type EmailDocument } from "@flock/email-sdk";
import { blockToMarkup, compileEditScript, fromMarkup, toMarkup } from "./index";
import { GLOBAL_STYLE_KINDS, PROPERTY_KINDS_BY_BLOCK_TYPE } from "./property-types";

/*
  PROPERTY-BASED ROUND TRIP. The corpus (apps/web markup-corpus.test.ts)
  covers what real emails look like; this covers what they COULD look like:
  thousands of seeded random documents that set every property of every
  block type, with the strings most likely to break a hand-written
  serializer (quotes, angle brackets, ampersands, entities, newlines, tabs,
  leading and trailing spaces, emoji, right-to-left text, things that look
  like numbers or booleans), and rich text with every mark combination.
*/

function createRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!;
  const integer = (max: number) => Math.floor(next() * max);
  return { next, pick, integer };
}

const TRICKY_STRINGS = [
  "plain",
  'He said "hi"',
  "it's",
  "<b>not a tag</b>",
  "a & b &amp; c &lt;",
  "&nbsp;&mdash;",
  "line one\nline two",
  "\n",
  " leading and trailing ",
  "\ttab",
  "2026",
  "true",
  "false",
  "0",
  "-1.5",
  "emoji 🎉👍🏽",
  "مرحبا بالعالم",
  "a=b c='d'",
  "{\"json\":1}",
  "[1,2]",
  "x/>y",
  "<!-- comment -->",
  "https://example.com/path?a=1&b=two%20words#frag",
  "#1f6f5c",
  "Georgia, 'Times New Roman', serif",
];

type Random = ReturnType<typeof createRandom>;

function randomValue({ random, kind }: { random: Random; kind: string }): unknown {
  if (kind === "number") return random.pick([0, 1, 12, 600, 0.5, 33.333, random.integer(1000)]);
  if (kind === "boolean") return random.next() < 0.5;
  /*
    An object property is written as JSON, so a string such as "false"
    would come back as the boolean it spells. Give it an object.
  */
  if (kind === "object") return { note: random.pick(TRICKY_STRINGS) };
  return random.pick(TRICKY_STRINGS);
}

const MARK_TYPES = ["bold", "italic", "underline", "strike", "link", "textStyle", "highlight"] as const;

function randomMarks(random: Random) {
  const marks = MARK_TYPES.filter(() => random.next() < 0.25).map((type) => {
    if (type === "link") return { type, attrs: { href: random.pick(TRICKY_STRINGS) } };
    if (type === "textStyle") {
      const attrs: Record<string, string> = {};
      if (random.next() < 0.6) attrs.color = random.pick(TRICKY_STRINGS);
      if (random.next() < 0.5) attrs.fontSize = random.pick(["14px", "2026", " 18px "]);
      if (random.next() < 0.5 || Object.keys(attrs).length === 0) attrs.fontFamily = random.pick(TRICKY_STRINGS);
      return { type, attrs };
    }
    if (type === "highlight") return { type, attrs: { color: random.pick(TRICKY_STRINGS) } };
    return { type };
  });
  return marks.sort(() => random.next() - 0.5);
}

function randomTextDoc(random: Random) {
  const content = Array.from({ length: 1 + random.integer(4) }, () => {
    const isHeading = random.next() < 0.3;
    const runs = Array.from({ length: random.integer(5) }, () =>
      random.next() < 0.15
        ? { type: "hardBreak" }
        : (() => {
            const marks = randomMarks(random);
            return { type: "text", text: random.pick(TRICKY_STRINGS), ...(marks.length > 0 ? { marks } : {}) };
          })(),
    );
    const attrs: Record<string, unknown> = isHeading ? { level: 1 + random.integer(3) } : {};
    if (random.next() < 0.3) attrs.textAlign = random.pick(["left", "center", "right"]);
    return {
      type: isHeading ? "heading" : "paragraph",
      ...(Object.keys(attrs).length > 0 ? { attrs } : {}),
      ...(runs.length > 0 ? { content: runs } : {}),
    };
  });
  return { type: "doc", content };
}

function randomProperties({ random, blockType }: { random: Random; blockType: string }) {
  const properties: Record<string, unknown> = {};
  for (const [name, kind] of PROPERTY_KINDS_BY_BLOCK_TYPE.get(blockType) ?? []) {
    if (name === "text" && blockType === "text") {
      properties.text = randomTextDoc(random);
      continue;
    }
    if (random.next() < 0.6) properties[name] = randomValue({ random, kind });
  }
  return properties;
}

const LEAF_TYPES: BlockType[] = ["text", "button", "image", "divider", "link", "code", "spacer"];

function randomDocument(seed: number): EmailDocument {
  const random = createRandom(seed);
  const doc: Record<string, unknown> = {};
  const add = ({ type, parentId }: { type: BlockType; parentId: string }) => {
    /*
      Short random ids can repeat across 2000 documents' worth of draws;
      draw again so a document never holds the same id twice.
    */
    let id = generateBlockId(type, random.next);
    while (doc[id] !== undefined) id = generateBlockId(type, random.next);
    doc[id] = { id, type, parentId, childrenIds: [], properties: randomProperties({ random, blockType: type }) };
    (doc[parentId] as { childrenIds: string[] }).childrenIds.push(id);
    return id;
  };
  const globals: Record<string, unknown> = {};
  for (const [name, kind] of GLOBAL_STYLE_KINDS) if (random.next() < 0.4) globals[name] = randomValue({ random, kind });
  doc.root = { id: "root", type: "root", parentId: null, childrenIds: [], properties: { globals } };
  for (let sectionIndex = 0; sectionIndex < 1 + random.integer(5); sectionIndex += 1) {
    const sectionId = add({ type: "section", parentId: "root" });
    for (let childIndex = 0; childIndex < random.integer(5); childIndex += 1) {
      if (random.next() < 0.3) {
        const rowId = add({ type: "row", parentId: sectionId });
        for (let columnIndex = 0; columnIndex < 1 + random.integer(4); columnIndex += 1) {
          const columnId = add({ type: "column", parentId: rowId });
          for (let leafIndex = 0; leafIndex < random.integer(4); leafIndex += 1) {
            add({ type: random.pick(LEAF_TYPES), parentId: columnId });
          }
        }
      } else {
        add({ type: random.pick(LEAF_TYPES), parentId: sectionId });
      }
    }
  }
  return doc as EmailDocument;
}

const DOCUMENT_COUNT = 2000;

describe(`property-based round trip (${DOCUMENT_COUNT} seeded random documents)`, () => {
  test("toMarkup then fromMarkup is the identity, indented and one-line", () => {
    for (let seed = 1; seed <= DOCUMENT_COUNT; seed += 1) {
      const doc = randomDocument(seed);
      const back = fromMarkup(toMarkup(doc));
      try {
        expect(back).toEqual(doc);
        expect(fromMarkup(toMarkup(doc, { shouldIndent: false }))).toEqual(doc);
      } catch (error) {
        throw new Error(`seed ${seed}: ${(error as Error).message.slice(0, 2000)}`);
      }
    }
  });

  test("blockToMarkup of each section parses back to the same subtree", async () => {
    const { parseBlocks } = await import("./markup");
    for (let seed = 1; seed <= 300; seed += 1) {
      const doc = randomDocument(seed);
      for (const sectionId of doc.root!.childrenIds as string[]) {
        const { blocks } = parseBlocks({ source: blockToMarkup(doc, sectionId), parentId: "root", takenIds: new Set() });
        for (const [id, block] of Object.entries(blocks)) expect(block).toEqual(doc[id]);
      }
    }
  });
});

describe("edit scripts against valid random edits", () => {
  test("set with tricky strings lands exactly as written", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = createRandom(seed);
      const value = random.pick(TRICKY_STRINGS.filter((text) => text.trim() !== ""));
      const quoted = `"${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/\n/g, "&#10;")}"`;
      const result = compileEditScript({
        doc: {
          root: { id: "root", type: "root", parentId: null, childrenIds: ["sec_aaaa"], properties: { globals: {} } },
          sec_aaaa: { id: "sec_aaaa", type: "section", parentId: "root", childrenIds: ["btn_aaaa"], properties: {} },
          btn_aaaa: { id: "btn_aaaa", type: "button", parentId: "sec_aaaa", childrenIds: [], properties: { label: "x", href: "https://x.com" } },
        } as unknown as EmailDocument,
        script: `set btn_aaaa label=${quoted}`,
      });
      expect(result.isOk && (result.doc.btn_aaaa!.properties as { label: string }).label).toBe(value);
    }
  });

  test("compiled operations always replay to the predicted document", () => {
    const base = randomDocument(7);
    const sectionId = (base.root!.childrenIds as string[])[0]!;
    const result = compileEditScript({
      doc: base,
      script: `insert into=root at=0 <section><text><p>New <b>top</b></p></text></section>\nmove ${sectionId} into=root at=0`,
    });
    if (result.isOk) {
      const replay = applyOperations(base, result.operations);
      expect(replay.isOk && replay.doc).toEqual(result.doc);
    }
  });
});
