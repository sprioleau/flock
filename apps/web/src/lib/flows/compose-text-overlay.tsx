import { ImageResponse } from "next/og";
import { composeFontSize, isLightColor } from "@flock/flows";

/*
  Draws Compose's line of copy as a transparent PNG the size of the
  picture, with a soft scrim on the text's side. next/og draws text from an
  embedded font, so it looks the same on every server with no system fonts.
*/
export async function renderComposeTextOverlay({
  width,
  height,
  text,
  color,
  position,
  margin,
}: {
  width: number;
  height: number;
  text: string;
  color: string;
  position: "top" | "center" | "bottom";
  margin: number;
}): Promise<Buffer> {
  const fontSize = composeFontSize({ width, height });
  const scrim = isLightColor(color) ? "0,0,0" : "255,255,255";
  const scrimBackground =
    position === "center"
      ? `rgba(${scrim},0.35)`
      : `linear-gradient(to ${position === "top" ? "bottom" : "top"}, rgba(${scrim},0.6), rgba(${scrim},0))`;
  const response = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: position === "top" ? "flex-start" : position === "bottom" ? "flex-end" : "center",
        }}
      >
        <div
          style={{
            display: "flex",
            width: "100%",
            padding: `${position === "center" ? margin / 2 : margin * 1.5}px ${margin}px ${position === "center" ? margin / 2 : margin}px`,
            background: scrimBackground,
            justifyContent: "center",
          }}
        >
          <div
            style={{
              display: "flex",
              color,
              fontSize,
              lineHeight: 1.2,
              textAlign: "center",
              maxWidth: width - margin * 2,
            }}
          >
            {text}
          </div>
        </div>
      </div>
    ),
    { width, height },
  );
  return Buffer.from(await response.arrayBuffer());
}
