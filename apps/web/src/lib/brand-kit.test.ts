import { describe, expect, it } from "vitest";
import { getRelativeLuminance } from "./brand-kit-extraction/color-utils";
import {
  buildSaveBrandKitPayload,
  getBrandKitValidationErrors,
  getContrastRatio,
  getEmailDesignDocValidationErrors,
  getImageStyleDocValidationErrors,
  listExtraBrandLogoVariants,
  MOCK_BRAND_KIT,
  type BrandKit,
} from "./brand-kit";

/**
 * CHARACTERIZATION of the WCAG contrast primitive.
 *
 * `getContrastRatio` is the public API three unrelated consumers measure
 * against — brand-kit validation, the theme contrast repair pass, and the
 * `low-contrast-edit` critique rule — and it delegates to the single
 * {@link getRelativeLuminance} in brand-kit-extraction/color-utils.ts. These
 * numbers are pinned to full precision on purpose: a nudged coefficient or a
 * moved gamma knee has to fail here, not silently reclassify every stored
 * theme.
 */
describe("getContrastRatio", () => {
  /*
    The sRGB coefficients (0.2126 / 0.7152 / 0.0722) — black on white is
    exactly 21 only when all three sum to 1.
  */
  it("returns exactly 21 for black on white, in every accepted hex spelling", () => {
    expect(getContrastRatio({ foreground: "#000000", background: "#ffffff" })).toBe(21);
    expect(getContrastRatio({ foreground: "#000", background: "#fff" })).toBe(21);
    expect(getContrastRatio({ foreground: "#FFF", background: "#000" })).toBe(21);
    expect(getContrastRatio({ foreground: "  #ffffff  ", background: "#000000" })).toBe(21);
    expect(getContrastRatio({ foreground: "ffffff", background: "000000" })).toBe(21);
  });

  /*
    Weighting per channel: an all-green pair separates the coefficients.
  */
  it("weights the channels unequally (green dominates red dominates blue)", () => {
    const red = getContrastRatio({ foreground: "#ff0000", background: "#000000" })!;
    const green = getContrastRatio({ foreground: "#00ff00", background: "#000000" })!;
    const blue = getContrastRatio({ foreground: "#0000ff", background: "#000000" })!;
    expect(green).toBeGreaterThan(red);
    expect(red).toBeGreaterThan(blue);
    expect(green).toBeCloseTo(15.303999999999998, 12);
    expect(red).toBeCloseTo(5.252, 12);
    expect(blue).toBeCloseTo(2.444, 12);
  });

  /*
    The 0.03928 gamma knee. #0a0a0a's channels (10/255 = 0.03921…) take the
    LINEAR branch; #0b0b0b's (11/255 = 0.04313…) take the power branch. Moving
    the threshold moves one of these two ratios.
  */
  it("switches branches at the 0.03928 gamma knee", () => {
    expect(getContrastRatio({ foreground: "#ffffff", background: "#0a0a0a" })).toBeCloseTo(
      19.79814571052481,
      12,
    );
    expect(getContrastRatio({ foreground: "#ffffff", background: "#0b0b0b" })).toBeCloseTo(
      19.682627652657427,
      12,
    );
  });

  /*
    Real theme colors, including a pair that sits just UNDER the 4.5 AA bar.
  */
  it("pins the ratios the AA threshold is judged against", () => {
    expect(getContrastRatio({ foreground: "#3730a3", background: "#ffffff" })).toBeCloseTo(
      9.933329874512658,
      12,
    );
    expect(getContrastRatio({ foreground: "#38bdf8", background: "#0b1120" })).toBeCloseTo(
      8.789519324585777,
      12,
    );
    /*
      4.478… — mid gray on white FAILS AA. The bar is not a rounding artifact.
    */
    expect(getContrastRatio({ foreground: "#777777", background: "#ffffff" })).toBeCloseTo(
      4.478089453577214,
      12,
    );
    expect(getContrastRatio({ foreground: "#777777", background: "#ffffff" })!).toBeLessThan(4.5);
  });

  /*
    Order-independence: the formula divides lighter by darker, not fg by bg.
  */
  it("is symmetric in foreground and background", () => {
    expect(getContrastRatio({ foreground: "#3730a3", background: "#ffffff" })).toBe(
      getContrastRatio({ foreground: "#ffffff", background: "#3730a3" }),
    );
  });

  /*
    THE NEGATIVE CASE. A color the parser cannot read must come back `null`,
    never a number: every consumer branches on null to stay silent rather than
    report a fabricated ratio (the critique rule's whole contract).
  */
  it("returns null — not a number — for anything that is not parseable hex", () => {
    const unparseable = [
      "rebeccapurple",
      "rgb(0,0,0)",
      "hsl(0, 0%, 0%)",
      "#12345",
      "#ggg",
      "#",
      "",
      "   ",
    ];
    for (const color of unparseable) {
      expect(getContrastRatio({ foreground: color, background: "#ffffff" })).toBeNull();
      expect(getContrastRatio({ foreground: "#ffffff", background: color })).toBeNull();
    }
  });
});

/*
  The single source of truth these ratios are built from. Pinned here too so a
  change to the shared helper fails at the helper, not only three layers up.
*/
describe("getRelativeLuminance (the shared primitive)", () => {
  it("pins the luminance of the endpoints and a mid gray", () => {
    expect(getRelativeLuminance("#000000")).toBe(0);
    expect(getRelativeLuminance("#ffffff")).toBe(1);
    expect(getRelativeLuminance("#777777")).toBeCloseTo(0.184474994500441, 12);
    expect(getRelativeLuminance("#3730a3")).toBeCloseTo(0.05570473479332773, 12);
  });

  it("reads short hex, uppercase and surrounding whitespace identically", () => {
    expect(getRelativeLuminance("#fff")).toBe(1);
    expect(getRelativeLuminance("#FFF")).toBe(1);
    expect(getRelativeLuminance("  #ffffff  ")).toBe(1);
    expect(getRelativeLuminance("ffffff")).toBe(1);
    expect(getRelativeLuminance("#AABBCC")).toBe(getRelativeLuminance("#abc"));
  });

  it("returns null for non-hex input", () => {
    expect(getRelativeLuminance("rebeccapurple")).toBeNull();
    expect(getRelativeLuminance("rgb(0,0,0)")).toBeNull();
    expect(getRelativeLuminance("#12345")).toBeNull();
  });
});

/*
  `buildSaveBrandKitPayload` is the one place three call sites (the brand kit
  panel's save, and the onboarding gate's URL-scrape save and archetype save)
  shape a `BrandKit` into `saveBrandKit`'s argument. The load-bearing rule is
  Convex-specific and easy to get wrong by hand: an optional field holding
  `undefined` must be an ABSENT KEY, not a present key valued `undefined` —
  Convex's object validator rejects the latter as a type mismatch rather than
  treating it as "no value".
*/
describe("buildSaveBrandKitPayload", () => {
  it("omits an unset optional field as a key entirely, rather than sending it as undefined", () => {
    const kit: BrandKit = {
      name: "Acme",
      fonts: MOCK_BRAND_KIT.fonts,
      variations: MOCK_BRAND_KIT.variations,
    };
    const payload = buildSaveBrandKitPayload(kit);
    expect("logoUrl" in payload).toBe(false);
    expect("faviconUrl" in payload).toBe(false);
    expect("logoVariants" in payload).toBe(false);
    expect("sourceUrl" in payload).toBe(false);
    expect("sourceImages" in payload).toBe(false);
    expect("sourceScreenshot" in payload).toBe(false);
    expect("colors" in payload).toBe(false);
    expect("toneOfVoice" in payload).toBe(false);
    expect("socialImageUrl" in payload).toBe(false);
    expect("socialLinks" in payload).toBe(false);
    expect("emailDesignDoc" in payload).toBe(false);
  });

  it("carries every set optional field through, plus the always-required fields", () => {
    const kit: BrandKit = {
      name: "Acme",
      sourceUrl: "https://acme.example",
      sourceScreenshot: {
        dataUrl: "data:image/jpeg;base64,cHJldmlldw==",
        mediaType: "image/jpeg",
        width: 1280,
        height: 900,
        byteLength: 7,
      },
      sourceImages: [
        { url: "https://acme.example/work.jpg", alt: "Acme work", width: 800, height: 600 },
      ],
      fonts: MOCK_BRAND_KIT.fonts,
      logoUrl: "https://acme.example/logo.png",
      faviconUrl: "https://acme.example/favicon.png",
      logoVariants: [
        { url: "https://acme.example/logo.png", kind: "primary", source: "header" },
        { url: "https://acme.example/logo-white.png", kind: "inverse", background: "dark", source: "footer" },
      ],
      colors: [
        { id: "color-111111", hex: "#111111", name: "Ink", category: "primary", orderIndex: 0, origin: "agent" },
      ],
      variations: MOCK_BRAND_KIT.variations,
    };
    const payload = buildSaveBrandKitPayload(kit);
    expect(payload.name).toBe("Acme");
    expect(payload.sourceUrl).toBe("https://acme.example");
    expect(payload.sourceImages).toEqual(kit.sourceImages);
    expect("sourceScreenshot" in payload).toBe(false);
    expect(payload.logoUrl).toBe("https://acme.example/logo.png");
    expect(payload.faviconUrl).toBe("https://acme.example/favicon.png");
    expect(payload.logoVariants).toEqual(kit.logoVariants);
    expect(payload.colors).toEqual(kit.colors);
    expect(payload.fonts).toBe(kit.fonts);
    expect(payload.variations).toBe(kit.variations);
  });

  it("never carries a server-managed field the mutation doesn't accept", () => {
    const kit: BrandKit = {
      name: "Acme",
      fonts: MOCK_BRAND_KIT.fonts,
      variations: MOCK_BRAND_KIT.variations,
      revision: 7,
      isStarterKit: true,
      logoConfirmedAtMs: Date.now(),
    };
    const payload: Record<string, unknown> = buildSaveBrandKitPayload(kit);
    expect("revision" in payload).toBe(false);
    expect("isStarterKit" in payload).toBe(false);
    expect("logoConfirmedAtMs" in payload).toBe(false);
  });

  it("omits a human-owned document so a wholesale save cannot replay provenance", () => {
    const payload = buildSaveBrandKitPayload({
      ...MOCK_BRAND_KIT,
      emailDesignDoc: {
        markdown: "# Human guidance",
        origin: "user",
        userEditedAtMs: 1_700_000_000_000,
      },
    });
    expect("emailDesignDoc" in payload).toBe(false);
  });

  it("also omits a human-owned image-style document from wholesale saves", () => {
    const payload = buildSaveBrandKitPayload({
      ...MOCK_BRAND_KIT,
      imageStyleDoc: {
        markdown: "## Human imagery",
        origin: "user",
        userEditedAtMs: 1_700_000_000_000,
      },
    });
    expect("imageStyleDoc" in payload).toBe(false);
  });
});

describe("email design document validation", () => {
  it("rejects an empty document", () => {
    expect(
      getEmailDesignDocValidationErrors({ markdown: "   ", origin: "agent" }),
    ).toContain("Email design guidance must not be empty.");
  });

  it("is part of the whole-kit validation gate", () => {
    const errors = getBrandKitValidationErrors({
      ...MOCK_BRAND_KIT,
      emailDesignDoc: { markdown: "   ", origin: "agent" },
    });
    expect(errors).toContain("Email design guidance must not be empty.");
  });

  it("rejects overlong documents through the whole-kit validation gate", () => {
    const errors = getBrandKitValidationErrors({
      ...MOCK_BRAND_KIT,
      emailDesignDoc: { markdown: "x".repeat(16_001), origin: "agent" },
    });
    expect(errors).toContain("Email design guidance can be up to 16000 characters.");
  });
});

describe("image style document validation", () => {
  it("rejects an empty document", () => {
    expect(
      getImageStyleDocValidationErrors({ markdown: "   ", origin: "agent" }),
    ).toContain("Image style guidance must not be empty.");
  });

  it("rejects an overlong document", () => {
    expect(
      getImageStyleDocValidationErrors({ markdown: "x".repeat(12_001), origin: "scraped" }),
    ).toContain("Image style guidance can be up to 12000 characters.");
  });

  it("is part of the whole-kit validation gate", () => {
    const errors = getBrandKitValidationErrors({
      ...MOCK_BRAND_KIT,
      imageStyleDoc: { markdown: "   ", origin: "agent" },
    });
    expect(errors).toContain("Image style guidance must not be empty.");
  });
});

describe("listExtraBrandLogoVariants", () => {
  it("leaves out the primary the Logo card already shows", () => {
    expect(
      listExtraBrandLogoVariants({
        /*
          Confirmed: the logo now has a durable URL, the primary variant still
          carries the scraped one.
        */
        logoUrl: "https://storage.example/logo",
        logoVariants: [
          { url: "https://acme.example/logo.svg", kind: "primary" },
          { url: "https://acme.example/logo-white.svg", kind: "inverse", background: "dark" },
          { url: "https://acme.example/apple-touch-icon.png", kind: "mark" },
        ],
      }).map((variant) => variant.kind),
    ).toEqual(["inverse", "mark"]);
  });

  it("is empty for a kit with no variants", () => {
    expect(listExtraBrandLogoVariants({ logoUrl: "https://acme.example/logo.svg" })).toEqual([]);
  });
});

describe("MOCK_BRAND_KIT fonts", () => {
  it("never sets a serif stack on any theme, so the fallback look is sans-serif", () => {
    for (const variation of MOCK_BRAND_KIT.variations) {
      for (const stack of [
        variation.globals.heading1FontFamily,
        variation.globals.heading2FontFamily,
        variation.globals.heading3FontFamily,
        variation.globals.paragraphFontFamily,
      ]) {
        expect(stack).toMatch(/sans-serif$/);
      }
    }
  });
});
