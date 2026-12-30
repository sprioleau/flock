import type { ReactNode } from "react";
import { Container, Section } from "react-email";
import type { SectionBlock } from "../../schema/blocks";
import { backgroundImageStyle, backgroundOverlayColors, type ResolvedSectionStyles } from "../styles";
import { blockPaddingStyle, type BlockAnnotation } from "./shared";

export interface SectionBlockViewProps {
  block: SectionBlock;
  resolvedStyles: ResolvedSectionStyles;
  children?: ReactNode;
  /*
    Dividers that cut into this section's photo (see dividers/photo-seams):
    laid along the photo's top and bottom edges, outside the padding.
  */
  topEdge?: ReactNode;
  bottomEdge?: ReactNode;
  /*
    Analysis-only stamp carrying this block's id onto the outermost element.
    Empty (and therefore absent from the HTML) on every ordinary render —
    see BLOCK_ANNOTATION_ATTRIBUTE in ./shared.
  */
  annotation?: BlockAnnotation;
}

/*
  section → React Email <Section> (a full-width band carrying
  outerBackgroundColor) wrapping a <Container> (the centered content area of
  globals.contentWidth carrying innerBackgroundColor and the section
  padding). The per-section Container is what makes outerBackgroundColor
  renderable as a full-bleed band on wide clients.

  With a background overlay (scrim), the scrim is its own layer rather than a
  gradient stacked into the photo's background-image: one client family
  ignores gradients inside an inline background-image and another strips the
  comma between stacked layers, and either would lose the photo too. So:

    Container  background-color = solid scrim color (images off, or no CSS
               background images, e.g. Word-engine Outlook) + the photo,
               declared exactly as without an overlay.
    inner td   background-color = the scrim color at the overlay opacity,
               carrying the section padding so the scrim covers the band.

  Sections without an overlay render exactly as before.
*/
export function SectionBlockView({ resolvedStyles, children, topEdge, bottomEdge, annotation = {} }: SectionBlockViewProps) {
  const overlayColors =
    resolvedStyles.backgroundOverlay === undefined
      ? undefined
      : backgroundOverlayColors(resolvedStyles.backgroundOverlay);
  const hasEdges = topEdge !== undefined || bottomEdge !== undefined;
  /*
    With an edge to draw, the padding moves off the photo's own cell onto an
    inner one so the edge can run the full width.
  */
  const content = hasEdges ? (
    <>
      {topEdge}
      <table width="100%" border={0} cellPadding={0} cellSpacing={0} role="presentation">
        <tbody>
          <tr>
            <td style={blockPaddingStyle(resolvedStyles)}>{children}</td>
          </tr>
        </tbody>
      </table>
      {bottomEdge}
    </>
  ) : (
    children
  );

  if (overlayColors === undefined) {
    return (
      <Section {...annotation} style={{ backgroundColor: resolvedStyles.outerBackgroundColor }}>
        <Container
          style={{
            width: "100%",
            maxWidth: `${resolvedStyles.contentWidth}px`,
            backgroundColor: resolvedStyles.innerBackgroundColor,
            ...backgroundImageStyle(resolvedStyles),
            ...(hasEdges ? {} : blockPaddingStyle(resolvedStyles)),
          }}
        >
          {content}
        </Container>
      </Section>
    );
  }

  return (
    <Section {...annotation} style={{ backgroundColor: resolvedStyles.outerBackgroundColor }}>
      <Container
        style={{
          width: "100%",
          maxWidth: `${resolvedStyles.contentWidth}px`,
          backgroundColor: overlayColors.solidColor,
          ...backgroundImageStyle(resolvedStyles),
        }}
      >
        <table width="100%" border={0} cellPadding={0} cellSpacing={0} role="presentation">
          <tbody>
            <tr>
              <td
                style={{
                  backgroundColor: overlayColors.translucentColor,
                  ...(hasEdges ? {} : blockPaddingStyle(resolvedStyles)),
                }}
              >
                {content}
              </td>
            </tr>
          </tbody>
        </table>
      </Container>
    </Section>
  );
}
