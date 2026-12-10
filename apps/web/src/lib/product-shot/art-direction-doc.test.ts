import { describe, expect, it } from "vitest";
import { MAX_IMAGE_STYLE_DOC_LENGTH } from "@/lib/brand-kit-extraction/assemble-image-style-doc";
import {
  formatArtDirectionSection,
  readArtDirectionStyleId,
  writeArtDirectionStyle,
} from "./art-direction-doc";

const SCRAPED_DOC = ["## Overview", "", "Bright, airy product photography.", "", "## Do Not", "", "No stock photos."].join("\n");

describe("art direction in the image style doc", () => {
  it("reads nothing from a doc without the section, or no doc", () => {
    expect(readArtDirectionStyleId(SCRAPED_DOC)).toBeNull();
    expect(readArtDirectionStyleId(undefined)).toBeNull();
    expect(readArtDirectionStyleId("")).toBeNull();
  });

  it("appends a readable section and reads the chosen style back", () => {
    const result = writeArtDirectionStyle({ markdown: SCRAPED_DOC, styleId: "tilted-float" });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(result.markdown.startsWith(SCRAPED_DOC)).toBe(true);
    expect(result.markdown).toContain("## Art Direction");
    expect(result.markdown).toContain("- Product shot style: Tilted float (`tilted-float`)");
    expect(readArtDirectionStyleId(result.markdown)).toBe("tilted-float");
  });

  it("replaces the section in place and keeps every other section byte for byte", () => {
    const withSection = [
      "## Overview",
      "",
      "Bright.",
      "",
      formatArtDirectionSection("bold-block"),
      "",
      "## Do Not",
      "",
      "No stock photos.",
    ].join("\n");
    const result = writeArtDirectionStyle({ markdown: withSection, styleId: "soft-mesh" });
    expect(result.isOk).toBe(true);
    if (!result.isOk) return;
    expect(readArtDirectionStyleId(result.markdown)).toBe("soft-mesh");
    expect(result.markdown.match(/## Art Direction/g)).toHaveLength(1);
    expect(result.markdown.startsWith("## Overview\n\nBright.\n\n## Art Direction")).toBe(true);
    expect(result.markdown.endsWith("## Do Not\n\nNo stock photos.")).toBe(true);
  });

  it("writes the section alone into an empty doc", () => {
    const result = writeArtDirectionStyle({ markdown: null, styleId: "gradient-glow" });
    expect(result).toEqual({ isOk: true, markdown: formatArtDirectionSection("gradient-glow") });
  });

  it("is idempotent", () => {
    const once = writeArtDirectionStyle({ markdown: SCRAPED_DOC, styleId: "bold-block" });
    if (!once.isOk) throw new Error("expected ok");
    const twice = writeArtDirectionStyle({ markdown: once.markdown, styleId: "bold-block" });
    expect(twice).toEqual(once);
  });

  it("tolerates a hand-edited section (heading case, extra prose) and ignores unknown styles", () => {
    expect(readArtDirectionStyleId("## art direction\n\nWe like it bold.\n- Product shot style: whatever (`bold-block`)")).toBe(
      "bold-block",
    );
    expect(readArtDirectionStyleId("## Art Direction\n\n- Product shot style: Neon (`neon-dream`)")).toBeNull();
    expect(readArtDirectionStyleId("## Overview\n\n- Product shot style: Bold (`bold-block`)")).toBeNull();
  });

  it("refuses to push the doc past its length limit", () => {
    const result = writeArtDirectionStyle({ markdown: "x".repeat(MAX_IMAGE_STYLE_DOC_LENGTH - 10), styleId: "bold-block" });
    expect(result.isOk).toBe(false);
  });
});
