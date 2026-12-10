import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/*
  An image shown over a subtle checkerboard, so a transparent logo reads as
  transparent instead of disappearing into the card behind it (a dark gray
  wordmark on a dark-mode tile was barely visible). The one place the app
  previews what a transparent SVG/PNG looks like: the brand kit's logo tile
  and other logo versions, the brand page's identity assets, the flows Brand
  node, the brand scan's chat card and library logo cards.

  The checks are light and low contrast in BOTH themes (tokens --checker-a/-b
  in globals.css, dimmed in .dark), the way image editors draw them: a dark
  logo stays legible in dark mode. `tone="dark"` uses dark checks instead,
  for a logo made for dark backgrounds (a white inverse version).

  When to use it (the flows Brand node's rule, generalized): always for a
  logo; for any other image only when transparency is plausible — see
  isTransparencyPlausible. `hasCheckerboard={false}` keeps the same layout
  without the checks.
*/
export function TransparentImagePreview({
  src,
  alt,
  tone = "light",
  hasCheckerboard = true,
  className,
  imageClassName,
  title,
  imageTestId,
  children,
}: {
  src: string;
  alt: string;
  tone?: "light" | "dark";
  hasCheckerboard?: boolean;
  /*
    The frame: size, padding, radius, border.
  */
  className?: string;
  /*
    The <img>'s classes; replaces the default (contain-fit filling the
    frame) rather than merging with it.
  */
  imageClassName?: string;
  title?: string;
  imageTestId?: string;
  /*
    Overlays drawn above the image (a zoom hint, a badge).
  */
  children?: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center overflow-hidden",
        hasCheckerboard &&
          (tone === "dark" ? "transparency-checkerboard-dark" : "transparency-checkerboard"),
        className,
      )}
      title={title}
      data-checkerboard={hasCheckerboard ? tone : undefined}
    >
      {/*
        Plain <img>: sources are arbitrary external hosts, data: URIs and
        Convex storage URLs, which next/image cannot optimize.
      */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        className={imageClassName ?? "size-full object-contain"}
        data-testid={imageTestId}
      />
      {children}
    </span>
  );
}

/*
  True when an image might have transparent areas worth showing checks
  behind: anything marked as a logo, or an SVG/PNG/WebP/GIF by data-URI type
  or file extension. A JPEG photo (most social cards) cannot be transparent,
  and checks behind it would only be noise at its edges.
*/
export function isTransparencyPlausible({
  url,
  isLogo = false,
}: {
  url: string;
  isLogo?: boolean;
}): boolean {
  if (isLogo) {
    return true;
  }
  const dataUriMatch = /^data:image\/([a-z0-9.+-]+)/i.exec(url);
  if (dataUriMatch !== null) {
    return /^(svg\+xml|png|webp|gif)$/i.test(dataUriMatch[1] ?? "");
  }
  try {
    return /\.(svg|png|webp|gif)$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}
