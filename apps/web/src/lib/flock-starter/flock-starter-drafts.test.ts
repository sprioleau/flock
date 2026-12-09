import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { checkDocumentIntegrity, emailDocumentSchema, type Block } from "@flock/email-sdk";
import { describe, expect, it } from "vitest";
import { buildFlockStarterDrafts, FLOCK_STARTER_IMAGES } from "./flock-starter-drafts";

const drafts = buildFlockStarterDrafts();
const publicDir = path.resolve(__dirname, "../../../public/flock-demo");

/*
  The pixel size of a PNG, GIF or baseline/progressive JPEG, read from
  its header, so the declared sizes can be checked against the real files.
*/
function readImageSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(file);
  if (bytes.toString("ascii", 0, 4) === "GIF8") {
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }
  if (bytes.readUInt32BE(0) === 0x89504e47) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  let offset = 2;
  while (offset < bytes.length) {
    const marker = bytes[offset + 1]!;
    const length = bytes.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
    }
    offset += 2 + length;
  }
  throw new Error(`No size found in ${file}`);
}

function blocksOf(index: number): Block[] {
  return Object.values(drafts[index]!.doc);
}

/*
  Every piece of copy in a draft, flattened, so the house style rules can
  be checked on what a reader would actually see.
*/
function collectCopy(blocks: Block[]): string[] {
  const strings: string[] = [];
  function walk(node: unknown) {
    if (node === null || typeof node !== "object") {
      return;
    }
    const record = node as Record<string, unknown>;
    if (record.type === "text" && typeof record.text === "string") {
      strings.push(record.text);
    }
    Object.values(record).forEach(walk);
  }
  blocks.forEach((block) => {
    if (block.type === "text") {
      walk(block.properties.text);
    }
    if (block.type === "button" && typeof block.properties.label === "string") {
      strings.push(block.properties.label);
    }
    if (block.type === "image" && typeof block.properties.alt === "string") {
      strings.push(block.properties.alt);
    }
  });
  return strings;
}

describe("buildFlockStarterDrafts", () => {
  it("builds three named drafts that pass the schema and integrity checks", () => {
    expect(drafts.map((draft) => draft.name)).toEqual(["Meet Flock", "Agents on review", "Flows"]);
    for (const draft of drafts) {
      expect(emailDocumentSchema.safeParse(draft.doc).success).toBe(true);
      expect(checkDocumentIntegrity(draft.doc).errors).toEqual([]);
    }
  });

  it("is deterministic, so the canvas keys stay stable", () => {
    expect(buildFlockStarterDrafts()).toEqual(drafts);
  });

  it("gives every image alt text, a width and an absolute URL to a file that ships", () => {
    for (const [index] of drafts.entries()) {
      for (const block of blocksOf(index)) {
        if (block.type !== "image") {
          continue;
        }
        expect(block.properties.alt?.length ?? 0).toBeGreaterThan(0);
        expect(block.properties.width).toBeGreaterThan(0);
        expect(block.properties.src).toMatch(/^https:\/\/flockto\.email\/flock-demo\//);
        const file = block.properties.src!.split("/flock-demo/")[1]!;
        expect(existsSync(path.join(publicDir, file))).toBe(true);
      }
    }
  });

  it("points every button at an absolute URL and carries a Resend unsubscribe link", () => {
    for (const [index] of drafts.entries()) {
      const blocks = blocksOf(index);
      for (const block of blocks) {
        if (block.type === "button") {
          expect(block.properties.href).toMatch(/^https:\/\//);
        }
      }
      expect(JSON.stringify(blocks)).toContain('"href":"{{{RESEND_UNSUBSCRIBE_URL}}}"');
      expect(JSON.stringify(blocks)).not.toContain("*|UNSUB|*");
    }
  });

  it("signs every footer with the Atlanta line instead of a postal address", () => {
    for (const [index] of drafts.entries()) {
      expect(JSON.stringify(blocksOf(index))).toContain("Made in Atlanta.");
    }
  });

  it("writes copy with no em-dashes and no Oxford commas", () => {
    for (const [index] of drafts.entries()) {
      for (const copy of collectCopy(blocksOf(index))) {
        expect(copy).not.toContain("—");
        expect(copy).not.toMatch(/, (and|or) /);
      }
    }
  });

  it("lists every shot it uses", () => {
    const used = new Set(
      drafts.flatMap((_, index) =>
        blocksOf(index).flatMap((block) => (block.type === "image" ? [block.properties.src!.split("/").pop()] : [])),
      ),
    );
    const declared = new Set<string>(Object.values(FLOCK_STARTER_IMAGES).map((image) => image.file));
    for (const file of used) {
      expect(declared.has(file!)).toBe(true);
    }
  });

  /*
    Email clients size images from the width attribute and the file's own
    aspect, so a declared size that drifts from the file shows up as a
    stretched or blurry shot.
  */
  it("declares the real pixel size of every shot", () => {
    for (const image of Object.values(FLOCK_STARTER_IMAGES)) {
      expect(readImageSize(path.join(publicDir, image.file))).toEqual({ width: image.width, height: image.height });
    }
  });

  /*
    The animated shots load in the inbox before anyone scrolls, so each
    stays under 500KB.
  */
  it("keeps every animated shot under 500KB", () => {
    const gifs = Object.values(FLOCK_STARTER_IMAGES).filter((image) => image.file.endsWith(".gif"));
    expect(gifs.length).toBeGreaterThan(0);
    for (const image of gifs) {
      expect(statSync(path.join(publicDir, image.file)).size).toBeLessThan(500 * 1024);
    }
  });
});
