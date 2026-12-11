import { Inter, Lora, Playfair_Display } from "next/font/google";
import type { ComposeTextLayout } from "@flock/flows";

/*
  The faces Compose's preview draws with: the same Google Fonts families
  the server renders (COMPOSE_FONT_FAMILIES in compose-text-overlay.tsx),
  so the preview and the final image use the same type.
*/
const inter = Inter({ subsets: ["latin"], weight: ["400", "700"], display: "swap" });
const lora = Lora({ subsets: ["latin"], weight: ["400", "700"], display: "swap" });
const playfair = Playfair_Display({ subsets: ["latin"], weight: ["400", "700"], display: "swap" });

export const COMPOSE_PREVIEW_FONTS: Record<ComposeTextLayout["font"], string> = {
  sans: inter.style.fontFamily,
  serif: lora.style.fontFamily,
  display: playfair.style.fontFamily,
};
