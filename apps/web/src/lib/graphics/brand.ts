import { getChroma, mixHexColors, normalizeCssColor } from "@/lib/brand-kit-extraction/color-utils";
import type { BrandColor } from "@/lib/brand-kit";
import { deriveProductShotPalette } from "@/lib/product-shot/palette";
import type { GraphicBrand, GraphicLogo } from "./recipe";

/*
  The brand kit as a graphic uses it: four grounds, an ink, accents that can
  carry a few words and one typeface.
*/

const NEUTRAL_CHROMA = 0.12;
const DEFAULT_FAMILY = "Inter";
const GENERIC_FAMILIES = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif", "-apple-system", "blinkmacsystemfont"]);
/*
  Email-safe fonts live on people's machines, not on a font service, so
  each is drawn in the closest open face.
*/
const OPEN_FACES: Record<string, string> = {
  arial: "Arimo",
  helvetica: "Arimo",
  "helvetica neue": "Arimo",
  "segoe ui": "Open Sans",
  verdana: "DM Sans",
  tahoma: "Open Sans",
  "trebuchet ms": "Fira Sans",
  georgia: "Gelasio",
  "times new roman": "Tinos",
  times: "Tinos",
  palatino: "EB Garamond",
  "palatino linotype": "EB Garamond",
  garamond: "EB Garamond",
  "courier new": "Cousine",
  courier: "Cousine",
  impact: "Anton",
};

export function resolveGraphicFont({
  headingStack,
  webFonts = [],
}: {
  headingStack: string;
  webFonts?: readonly { family: string; url: string; roles: readonly string[] }[];
}): GraphicBrand["font"] {
  const webFont = webFonts.find((font) => font.roles.includes("heading")) ?? webFonts[0];
  if (webFont !== undefined) {
    return { family: webFont.family, url: webFont.url };
  }
  const families = headingStack.split(",").map((family) => family.trim().replace(/^['"]|['"]$/g, ""));
  const named = families.find((family) => family !== "" && !GENERIC_FAMILIES.has(family.toLowerCase()));
  if (named === undefined) {
    return { family: /(^|,)\s*serif\s*$/i.test(headingStack) ? "Gelasio" : DEFAULT_FAMILY };
  }
  return { family: OPEN_FACES[named.toLowerCase()] ?? named };
}

export function buildGraphicBrand({
  name,
  colors,
  headingStack,
  webFonts,
  logos,
}: {
  name: string;
  colors: readonly Pick<BrandColor, "hex" | "category">[];
  headingStack: string;
  webFonts?: readonly { family: string; url: string; roles: readonly string[] }[];
  logos: GraphicLogo[];
}): GraphicBrand {
  const palette = deriveProductShotPalette(colors);
  /*
    The palette brightens a brand color for glowing backdrops. A flat ground
    must be the brand's exact color, so the authored one wins when it is a
    color at all.
  */
  const authored = colors
    .filter((color) => color.category === "primary")
    .map((color) => normalizeCssColor(color.hex))
    .find((hex): hex is string => hex !== null && /^#[0-9a-f]{6}$/i.test(hex) && (getChroma(hex) ?? 0) >= NEUTRAL_CHROMA);
  const brand = authored ?? palette.primary;
  const tint = mixHexColors({ base: brand, target: "#ffffff", amount: 0.72 });
  const others = colors
    .map((color) => normalizeCssColor(color.hex))
    .filter((hex): hex is string => hex !== null && /^#[0-9a-f]{6}$/i.test(hex) && (getChroma(hex) ?? 0) >= NEUTRAL_CHROMA && hex !== brand);
  return {
    name: name.slice(0, 120),
    colors: {
      brand,
      dark: palette.deep,
      light: mixHexColors({ base: brand, target: "#ffffff", amount: 0.94 }),
      tint,
      ink: mixHexColors({ base: "#0c0c12", target: brand, amount: 0.12 }),
      /*
        Tried in order against the ground, so a light ground gets the brand
        color itself and the brand ground gets a second color or the tint.
      */
      accents: [...new Set([brand, ...others, tint])].slice(0, 8),
    },
    font: resolveGraphicFont({ headingStack, ...(webFonts === undefined ? {} : { webFonts }) }),
    logos: logos.slice(0, 4),
  };
}
