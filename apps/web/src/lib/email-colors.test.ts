import { describe, expect, it } from "vitest";
import { resolveGlobalStyles, ROOT_BLOCK_ID, type EmailDocument } from "@flock/email-sdk";
import { collectEmailColors, MAX_EMAIL_COLORS } from "./email-colors";

const globals = resolveGlobalStyles({
  emailBackgroundColor: "#F2F0EB",
  contentBackgroundColor: "#ffffff",
});

function buildDoc(sections: Array<Record<string, unknown>>): EmailDocument {
  const doc: Record<string, unknown> = {
    [ROOT_BLOCK_ID]: {
      id: ROOT_BLOCK_ID,
      type: "root",
      parentId: null,
      childrenIds: sections.map((_, index) => `section-${index}`),
      properties: { globals: {} },
    },
  };
  sections.forEach((properties, index) => {
    doc[`section-${index}`] = {
      id: `section-${index}`,
      type: "section",
      parentId: ROOT_BLOCK_ID,
      childrenIds: [],
      properties,
    };
  });
  return doc as EmailDocument;
}

describe("collectEmailColors", () => {
  it("includes the resolved globals, lower-cased and deduped", () => {
    const colors = collectEmailColors({ doc: buildDoc([]), globals });
    expect(colors).toContain("#f2f0eb");
    expect(colors).toContain("#ffffff");
    expect(new Set(colors).size).toBe(colors.length);
  });

  it("ranks colors used by many blocks first", () => {
    const doc = buildDoc([
      { innerBackgroundColor: "#006241" },
      { innerBackgroundColor: "#006241" },
      { innerBackgroundColor: "#006241" },
      { innerBackgroundColor: "#C8102E" },
    ]);
    const colors = collectEmailColors({ doc, globals });
    expect(colors[0]).toBe("#006241");
    expect(colors).toContain("#c8102e");
  });

  it("expands short hex and skips values that are not hex", () => {
    const doc = buildDoc([{ innerBackgroundColor: "#abc" }, { innerBackgroundColor: "rgb(1,2,3)" }]);
    const colors = collectEmailColors({ doc, globals });
    expect(colors).toContain("#aabbcc");
    expect(colors.some((color) => color.startsWith("rgb"))).toBe(false);
  });

  it("caps the list", () => {
    const doc = buildDoc(
      Array.from({ length: 20 }, (_, index) => ({
        innerBackgroundColor: `#${index.toString(16).padStart(2, "0")}0000`,
      })),
    );
    expect(collectEmailColors({ doc, globals })).toHaveLength(MAX_EMAIL_COLORS);
  });
});
