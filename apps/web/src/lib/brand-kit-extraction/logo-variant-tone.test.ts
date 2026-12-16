import { describe, expect, it } from "vitest";
import { addLogoVariantTones } from "./logo-variant-tone";

const CREAM_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 20"><path d="M0 0h100v20H0z" fill="#f1e5d5"/></svg>';
const INK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 20"><path d="M0 0h100v20H0z" fill="#1a1a1a"/></svg>';

describe("addLogoVariantTones", () => {
  it("marks a cream SVG as made for a dark background and an ink SVG for a light one", async () => {
    const fetchSvgText = async (url: string) => (url.includes("cream") ? CREAM_SVG : INK_SVG);
    const result = await addLogoVariantTones({
      variants: [
        { url: "https://cdn.test/cream.svg", kind: "primary" },
        { url: "https://cdn.test/ink.svg?v=2", kind: "inverse" },
      ],
      fetchSvgText,
    });
    expect(result.map((variant) => variant.background)).toEqual(["dark", "light"]);
  });

  it("keeps what the page already said and never fetches rasters", async () => {
    const fetched: string[] = [];
    const result = await addLogoVariantTones({
      variants: [
        { url: "https://cdn.test/known.svg", kind: "primary", background: "light" },
        { url: "https://cdn.test/photo.png", kind: "wordmark" },
      ],
      fetchSvgText: async (url) => {
        fetched.push(url);
        return CREAM_SVG;
      },
    });
    expect(fetched).toEqual([]);
    expect(result.map((variant) => variant.background)).toEqual(["light", undefined]);
  });

  it("leaves the tone unknown when the file cannot be read", async () => {
    const result = await addLogoVariantTones({
      variants: [{ url: "https://cdn.test/a.svg", kind: "primary" }],
      fetchSvgText: async () => {
        throw new Error("timeout");
      },
    });
    expect(result[0]?.background).toBeUndefined();
  });
});
