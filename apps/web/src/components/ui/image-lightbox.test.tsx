import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getLightboxStageClassName, LightboxStage } from "./image-lightbox";

describe("LightboxStage", () => {
  it("opens a possibly transparent image on the clicked tile's checkerboard, with a background switcher", () => {
    const markup = renderToStaticMarkup(
      <LightboxStage imageUrl="https://example.com/logo.svg" title="Logo" transparencyTone="light" />,
    );
    expect(markup).toContain('data-backdrop="transparent"');
    expect(markup).toContain("transparency-checkerboard");
    expect(markup).toContain('aria-label="Background"');
    for (const label of ["Transparent", "Light", "Dark"]) {
      expect(markup).toContain(`>${label}</button>`);
    }
  });

  it("keeps the dark checks of a logo made for dark backgrounds", () => {
    const markup = renderToStaticMarkup(
      <LightboxStage imageUrl="https://example.com/logo-white.svg" title="Inverse logo" transparencyTone="dark" />,
    );
    expect(markup).toContain("transparency-checkerboard-dark");
  });

  it("shows a photo on the plain stage with no switcher", () => {
    const markup = renderToStaticMarkup(
      <LightboxStage imageUrl="https://example.com/photo.jpg" title="Photo" />,
    );
    expect(markup).not.toContain('aria-label="Background"');
    expect(markup).not.toContain("transparency-checkerboard");
    expect(markup).toContain("bg-muted");
  });
});

describe("getLightboxStageClassName", () => {
  it("gives Light and Dark fixed stages that do not follow the app theme", () => {
    const light = getLightboxStageClassName({ backdrop: "light", tone: "light" });
    const dark = getLightboxStageClassName({ backdrop: "dark", tone: "light" });
    expect(light).not.toBe(dark);
    expect(light).not.toContain("muted");
    expect(dark).not.toContain("muted");
    expect(light).not.toContain("checkerboard");
    expect(dark).not.toContain("checkerboard");
  });
});
