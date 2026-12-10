import { isValidElement, type ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { isTransparencyPlausible, TransparentImagePreview } from "./transparent-image-preview";

type ElementWithProps = ReactElement<{ className?: string; children?: unknown; src?: string }>;

describe("isTransparencyPlausible", () => {
  it("is always true for a logo, whatever its address", () => {
    expect(isTransparencyPlausible({ url: "https://storage.convex.cloud/abc", isLogo: true })).toBe(true);
    expect(isTransparencyPlausible({ url: "https://acme.test/logo.jpg", isLogo: true })).toBe(true);
  });

  it("is true for SVG/PNG/WebP/GIF by extension or data-URI type", () => {
    expect(isTransparencyPlausible({ url: "https://acme.test/og.png?v=2" })).toBe(true);
    expect(isTransparencyPlausible({ url: "https://acme.test/mark.SVG" })).toBe(true);
    expect(isTransparencyPlausible({ url: "data:image/svg+xml,%3Csvg%3E" })).toBe(true);
    expect(isTransparencyPlausible({ url: "data:image/png;base64,AAAA" })).toBe(true);
  });

  it("is false for photos and unknown addresses", () => {
    expect(isTransparencyPlausible({ url: "https://acme.test/og.jpg" })).toBe(false);
    expect(isTransparencyPlausible({ url: "data:image/jpeg;base64,AAAA" })).toBe(false);
    expect(isTransparencyPlausible({ url: "https://storage.convex.cloud/abc" })).toBe(false);
    expect(isTransparencyPlausible({ url: "not a url" })).toBe(false);
  });
});

describe("TransparentImagePreview", () => {
  function render(props: Parameters<typeof TransparentImagePreview>[0]): ElementWithProps {
    return TransparentImagePreview(props) as ElementWithProps;
  }

  it("draws the light checks by default and the dark ones for a dark-background logo", () => {
    expect(render({ src: "https://a.test/l.svg", alt: "" }).props.className).toContain("transparency-checkerboard");
    expect(render({ src: "https://a.test/l.svg", alt: "", tone: "dark" }).props.className).toContain(
      "transparency-checkerboard-dark",
    );
  });

  it("keeps the frame without checks when asked", () => {
    expect(render({ src: "https://a.test/p.jpg", alt: "", hasCheckerboard: false }).props.className).not.toContain(
      "checkerboard",
    );
  });

  it("renders the image itself, contain-fit unless the caller sizes it", () => {
    const children = render({ src: "https://a.test/l.svg", alt: "Acme logo" }).props.children as unknown[];
    const image = children.find((child) => isValidElement(child) && child.type === "img") as ElementWithProps;
    expect(image.props.src).toBe("https://a.test/l.svg");
    expect(image.props.className).toBe("size-full object-contain");
  });
});
