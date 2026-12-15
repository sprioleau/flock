import { describe, expect, it } from "vitest";
import {
  getBandColorForInk,
  getLogoFormatRank,
  getTextColorForBand,
  isFaviconClassUrl,
  isLogoFileUsable,
  pickLogoForBand,
} from "./brand-logo-selection";

describe("isLogoFileUsable", () => {
  it("rejects an empty file", () => {
    expect(isLogoFileUsable({ contentType: "image/x-icon", byteLength: 0 })).toBe(false);
  });

  it("rejects a response that is not an image", () => {
    expect(isLogoFileUsable({ contentType: "text/html; charset=utf-8", byteLength: 4000 })).toBe(false);
  });

  it("rejects a stub too small to be a picture", () => {
    expect(isLogoFileUsable({ contentType: "image/png", byteLength: 20 })).toBe(false);
  });

  it("accepts a real image and treats unknown facts as no evidence against it", () => {
    expect(isLogoFileUsable({ contentType: "image/svg+xml", byteLength: 1200 })).toBe(true);
    expect(isLogoFileUsable({})).toBe(true);
  });
});

describe("logo format preference", () => {
  it("ranks SVG before PNG before other raster before favicons", () => {
    const urls = [
      "https://x.com/favicon.ico",
      "https://x.com/a.jpg",
      "https://x.com/a.png?v=2",
      "https://x.com/a.svg",
    ];
    const sorted = [...urls].sort((a, b) => getLogoFormatRank(a) - getLogoFormatRank(b));
    expect(sorted).toEqual([
      "https://x.com/a.svg",
      "https://x.com/a.png?v=2",
      "https://x.com/a.jpg",
      "https://x.com/favicon.ico",
    ]);
  });

  it("recognises favicon-class files by extension ignoring the query string", () => {
    expect(isFaviconClassUrl("https://x.com/media/favicon.ico?v=1")).toBe(true);
    expect(isFaviconClassUrl("https://x.com/logo.png")).toBe(false);
  });
});

describe("pickLogoForBand", () => {
  const cream = { url: "https://x.com/cream.svg", background: "dark" as const };
  const ink = { url: "https://x.com/ink.svg", background: "light" as const };

  it("keeps a cream logo on a dark band", () => {
    expect(pickLogoForBand({ candidates: [cream, ink], bandColor: "#1a1a1a" })).toEqual({
      kind: "logo",
      candidate: cream,
    });
  });

  it("swaps a cream primary for the dark variant on a white band", () => {
    expect(pickLogoForBand({ candidates: [cream, ink], bandColor: "#ffffff" })).toEqual({
      kind: "logo",
      candidate: ink,
    });
  });

  it("never swaps in a mark for the full logo", () => {
    const mark = { url: "https://x.com/mark.svg", background: "light" as const, isMark: true };
    expect(pickLogoForBand({ candidates: [cream, mark], bandColor: "#ffffff" })).toEqual({
      kind: "none",
      ink: "light",
    });
  });

  it("reports the ink when no variant contrasts so the caller can fix the band", () => {
    const choice = pickLogoForBand({ candidates: [cream], bandColor: "#ffffff" });
    expect(choice).toEqual({ kind: "none", ink: "light" });
    expect(getBandColorForInk("light")).toBe("#1a1a1a");
  });

  it("leaves a logo of unknown color alone", () => {
    const unknown = { url: "https://x.com/logo.png" };
    expect(pickLogoForBand({ candidates: [unknown], bandColor: "#ffffff" })).toEqual({
      kind: "logo",
      candidate: unknown,
    });
  });
});

describe("getTextColorForBand", () => {
  it("returns white text on a dark band and dark text on a light one", () => {
    expect(getTextColorForBand("#1a1a1a")).toBe("#ffffff");
    expect(getTextColorForBand("#f1e5d5")).toBe("#111111");
  });
});
