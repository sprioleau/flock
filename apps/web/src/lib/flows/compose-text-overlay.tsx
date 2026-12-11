import { ImageResponse } from "next/og";
import type { ComposeTextLayout } from "@flock/flows";

/*
  Draws Compose's headline and the overlay behind it as a transparent PNG
  the size of the picture. The layout comes from layoutComposeText in
  @flock/flows, the same one the browser preview uses, so the two match.
*/

/*
  The three faces Compose offers, by Google Fonts family. The browser
  preview loads the same families with next/font (compose-fonts.ts).
*/
export const COMPOSE_FONT_FAMILIES: Record<ComposeTextLayout["font"], string> = {
  sans: "Inter",
  serif: "Lora",
  display: "Playfair Display",
};

const fontCache = new Map<string, Promise<ArrayBuffer | null>>();

/*
  Fetches one face as TrueType from Google Fonts, once per server instance.
  An old user agent makes the CSS point at .ttf files, which next/og reads.
  Null when it can't be fetched: the default face draws instead.
*/
function loadFont(family: string, weight: 400 | 700): Promise<ArrayBuffer | null> {
  const key = `${family}:${weight}`;
  const cached = fontCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const load = (async () => {
    const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@${weight}`;
    const css = await fetch(cssUrl, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 6.1) AppleWebKit/534.30" } })
      .then((response) => (response.ok ? response.text() : null))
      .catch(() => null);
    const fontUrl = css?.match(/src:\s*url\(([^)]+)\)\s*format\('(?:truetype|opentype)'\)/)?.[1];
    if (fontUrl === undefined) {
      return null;
    }
    return await fetch(fontUrl)
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .catch(() => null);
  })();
  fontCache.set(key, load);
  void load.then((data) => {
    if (data === null) {
      fontCache.delete(key);
    }
  });
  return load;
}

export async function renderComposeTextOverlay({
  width,
  height,
  text,
  layout,
}: {
  width: number;
  height: number;
  text: string;
  layout: ComposeTextLayout;
}): Promise<Buffer> {
  const family = COMPOSE_FONT_FAMILIES[layout.font];
  const fontData = await loadFont(family, layout.weight);
  const response = new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", position: "relative" }}>
        {layout.overlay !== null && (
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: "100%",
              height: "100%",
              display: "flex",
              // next/og throws on an undefined style value, so only the one that applies is set.
              ...(layout.overlay.startsWith("linear-gradient")
                ? { backgroundImage: layout.overlay }
                : { backgroundColor: layout.overlay }),
            }}
          />
        )}
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            justifyContent: layout.row === "top" ? "flex-start" : layout.row === "bottom" ? "flex-end" : "center",
            alignItems: layout.column === "left" ? "flex-start" : layout.column === "right" ? "flex-end" : "center",
            padding: `${layout.paddingY}px ${layout.paddingX}px`,
          }}
        >
          <div
            style={{
              display: "flex",
              width: layout.boxWidth,
              flexShrink: 0,
              wordBreak: "break-word",
              justifyContent: layout.align === "left" ? "flex-start" : layout.align === "right" ? "flex-end" : "center",
              textAlign: layout.align,
              color: layout.color,
              fontSize: layout.fontSize,
              lineHeight: layout.lineHeight,
              fontWeight: layout.weight,
              ...(fontData === null ? {} : { fontFamily: family }),
            }}
          >
            {text}
          </div>
        </div>
      </div>
    ),
    {
      width,
      height,
      ...(fontData === null ? {} : { fonts: [{ name: family, data: fontData, weight: layout.weight, style: "normal" }] }),
    },
  );
  return Buffer.from(await response.arrayBuffer());
}
