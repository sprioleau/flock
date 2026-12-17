import type { CSSProperties } from "react";
import { Column, Img, Link, Row } from "react-email";
import { buildDividerImageUrl } from "../../dividers/divider-spec";
import type { ImageBlock } from "../../schema/blocks";
import { getFocalObjectPosition, resolveFocalPoint } from "../focal-crop";
import { MOBILE_FILL_ROW_CLASS } from "../mobile";
import { getIsOriginalShapeCut } from "../image-shape";
import { getShapeCropAspect } from "../shape-crop";
import { resolveImageShapeCss, type ResolvedImageStyles } from "../styles";
import { blockPaddingStyle, type BlockAnnotation } from "./shared";

export interface ImageBlockViewProps {
  block: ImageBlock;
  resolvedStyles: ResolvedImageStyles;
  /*
    The image's own width over height, once known. Only the editor canvas
    passes it (it has loaded the image), so the CSS crop lands on exactly
    the window the proxy cuts; the HTML renderer leaves it out.
  */
  imageRatio?: number;
  /*
    Width in px of the box the block sits in (its column, or the section's
    content), when the caller knows it. A shape's corners are sized from the
    image's display width, which this pins down inside a narrow column; the
    canvas and the HTML renderer both pass it, from the same layout math.
  */
  availableWidth?: number;
  /*
    Analysis-only stamp carrying this block's id onto the outermost element.
    Empty (and therefore absent from the HTML) on every ordinary render —
    see BLOCK_ANNOTATION_ATTRIBUTE in ./shared.
  */
  annotation?: BlockAnnotation;
}

/*
  The image URL an image block renders. A divider's picture is derived from
  its spec, never from src, so a spec edited by hand or by the agent can
  never show a stale picture. It always points at the production site,
  because a sent email has to work wherever it is opened.
*/
export function getImageRenderSrc(block: ImageBlock): string {
  const { divider, src } = block.properties;
  return divider === undefined ? src : buildDividerImageUrl(divider);
}

/*
  React Email's <Img> is display:block, so alignment is margin-based.
*/
const ALIGN_MARGINS: Record<ResolvedImageStyles["align"], CSSProperties> = {
  left: { marginLeft: 0, marginRight: "auto" },
  center: { marginLeft: "auto", marginRight: "auto" },
  right: { marginLeft: "auto", marginRight: 0 },
};

/*
  image → React Email <Img>, wrapped in <Link> when href is set. Width caps
  at the available width; height always tracks the aspect ratio. The block
  background goes on the wrapping <Column> (a td, email-safe like the column
  block's background) so it fills the block's bounds — through the padding
  and around an image narrower than the block.

  Border and corner radius sit on the <img> itself (not the wrapping cell),
  so they frame the picture rather than the padded block. `border-radius` is
  emitted plainly, the same graceful-degradation contract ButtonBlockView
  already keeps for the button's corners: Word-engine Outlook ignores the
  declaration and shows square corners — no VML fallback, no editor warning.
  Both are skipped entirely at their zero/none defaults so an unstyled image
  renders exactly the markup it always has. A shape (circle, pill, arch) is
  the same declaration with a different value, resolved in styles.ts.

  Every other shape (see ../image-shape) is four px radii sized from the
  image's display width, which availableWidth pins down; the original
  one-click cuts keep the markup they always had.

  A shape that needs fixed proportions (see ../shape-crop) also holds them
  with aspect-ratio and object-fit: cover, a centred crop wherever CSS can
  do it (the editor canvas, Apple Mail), positioned on the focal point
  (../focal-crop). Exported and sent HTML points the src at a cropped copy
  as well, for the clients that ignore both.

  A fill-row image (its crop ratio measured by the editor from the row)
  spans its column's width, so its height meets the tallest neighbour, and
  carries the class the phone rule caps once its row stacks (../mobile).
*/
/*
  The width the image shows at inside a box `availableWidth` wide: the box
  less the block's padding, and no wider than the image's own width unless
  it fills its row.
*/
function getImageDisplayWidth({
  block,
  resolvedStyles,
  availableWidth,
  isFillingRow,
}: {
  block: ImageBlock;
  resolvedStyles: ResolvedImageStyles;
  availableWidth: number;
  isFillingRow: boolean;
}): number {
  const box = Math.max(1, availableWidth - resolvedStyles.paddingLeft - resolvedStyles.paddingRight);
  const { width } = block.properties;
  return isFillingRow || width === undefined ? box : Math.min(width, box);
}

export function ImageBlockView({
  block,
  resolvedStyles,
  imageRatio,
  availableWidth,
  annotation = {},
}: ImageBlockViewProps) {
  const { alt, width, href, naturalSize } = block.properties;
  const src = getImageRenderSrc(block);
  const hasBorder = resolvedStyles.borderWidth > 0 && resolvedStyles.borderStyle !== "none";
  const shapeAspect = getShapeCropAspect(block.properties);
  const isFillingRow = shapeAspect !== null && shapeAspect.preset === null;
  const cornerRadiusCss =
    availableWidth === undefined || getIsOriginalShapeCut(block.properties)
      ? resolvedStyles.cornerRadiusCss
      : resolveImageShapeCss({
          properties: block.properties,
          cornerRadius: resolvedStyles.borderRadius,
          displayWidth: getImageDisplayWidth({ block, resolvedStyles, availableWidth, isFillingRow }),
        });
  /*
    With the picture's own size known (and no crop changing its proportion),
    both attributes go out so a client holds the space before the image
    loads or with images off; CSS height:auto still lets the loaded picture
    decide.
  */
  const reservedSize =
    naturalSize === undefined || shapeAspect !== null
      ? undefined
      : (() => {
          const box =
            availableWidth === undefined
              ? naturalSize.width
              : Math.max(1, availableWidth - resolvedStyles.paddingLeft - resolvedStyles.paddingRight);
          const displayWidth = Math.round(Math.min(width ?? naturalSize.width, box));
          return { width: displayWidth, height: Math.round((displayWidth * naturalSize.height) / naturalSize.width) };
        })();
  const image = (
    <Img
      src={src}
      alt={alt}
      {...(reservedSize !== undefined
        ? reservedSize
        : width !== undefined
          ? {
              /*
                Outlook takes the attribute literally, so it never exceeds
                the box the image sits in.
              */
              width:
                availableWidth === undefined
                  ? width
                  : Math.round(
                      Math.min(width, Math.max(1, availableWidth - resolvedStyles.paddingLeft - resolvedStyles.paddingRight)),
                    ),
            }
          : {})}
      {...(isFillingRow ? { className: MOBILE_FILL_ROW_CLASS } : {})}
      style={{
        maxWidth: "100%",
        height: "auto",
        ...(isFillingRow ? { width: "100%" } : {}),
        ...(shapeAspect !== null
          ? {
              aspectRatio: shapeAspect.ratio,
              objectFit: "cover",
              objectPosition: getFocalObjectPosition({
                imageRatio,
                cropRatio: shapeAspect.ratio,
                focalPoint: resolveFocalPoint(block.properties),
              }),
            }
          : {}),
        ...ALIGN_MARGINS[resolvedStyles.align],
        ...(cornerRadiusCss !== undefined ? { borderRadius: cornerRadiusCss } : {}),
        /*
          React Email's Img sets `border: none` in its own base style, so the
          shorthand (not the longhands) is what reliably overrides it.
        */
        ...(hasBorder
          ? {
              border: `${resolvedStyles.borderWidth}px ${resolvedStyles.borderStyle} ${resolvedStyles.borderColor}`,
            }
          : {}),
      }}
    />
  );
  return (
    <Row {...annotation}>
      <Column
        style={{
          ...(resolvedStyles.backgroundColor !== undefined
            ? { backgroundColor: resolvedStyles.backgroundColor }
            : {}),
          ...blockPaddingStyle(resolvedStyles),
        }}
      >
        {href !== undefined ? <Link href={href}>{image}</Link> : image}
      </Column>
    </Row>
  );
}
