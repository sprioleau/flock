import type { ReactElement } from "react";
import { Body, Head, Html, Preview } from "react-email";
import { expandComponentInstances } from "../components/expand";
import type { EmailDocument } from "../store/document";
import { findPhotoSeams, resolveJoinedDividerStyles } from "../dividers/photo-seams";
import { suppressHairlinesAtShapedDividers } from "../dividers/hairlines";
import { stripEmptyColumnSlots } from "../store/empty-slots";
import { checkDocumentIntegrity } from "../store/integrity";
import { inflate, type EmailTreeNode } from "../store/tree";
import type { GlobalStyles } from "../schema/globals";
import { webFontSchema, type SectionBlock, type WebFont } from "../schema/blocks";
import { DocumentIntegrityError } from "./errors";
import { withEstimatedFillRowRatios } from "./estimate-fill-row";
import { resolveBlockStyles, resolveColumnStylesInRow, resolveSectionStylesInFlow } from "./styles";
import { resolveSurfaceGlobals } from "./surface";
import { buildBlockAnnotation } from "./blocks/shared";
import { buildMobileStyles, mobileColumnRoles, phoneRowWidthPx, shouldStackRowOnMobile, type MobileColumnRole } from "./mobile";
import { SectionBlockView } from "./blocks/SectionBlockView";
import { RowBlockView, getFixedRowGroupWidth, getShouldShrinkRowToContent } from "./blocks/RowBlockView";
import { ColumnBlockView } from "./blocks/ColumnBlockView";
import { TextBlockView } from "./blocks/TextBlockView";
import { ButtonBlockView } from "./blocks/ButtonBlockView";
import { ImageBlockView } from "./blocks/ImageBlockView";
import { DividerBlockView } from "./blocks/DividerBlockView";
import { LinkBlockView } from "./blocks/LinkBlockView";
import { CodeBlockView } from "./blocks/CodeBlockView";
import { SpacerBlockView } from "./blocks/SpacerBlockView";

/*
  Recursive traversal of the inflated tree: each block type renders through
  its wrapper view with styles resolved from
  DEFAULT_GLOBAL_STYLES → root.properties.globals → block overrides.
*/
interface RenderTreeNodeOptions {
  node: EmailTreeNode;
  /*
    Inside a column sized to fit its content: text there keeps its words
    whole, since a fit cell takes its width from them.
  */
  isInFitColumn?: boolean;
  globals: GlobalStyles | undefined;
  /*
    The section directly above this one, so a band that continues the band
    above can start flush. Undefined for everything but a root's sections.
  */
  previousSection?: SectionBlock;
  /*
    Dividers that cut into this section's photo, already rendered.
  */
  topEdge?: ReactElement;
  bottomEdge?: ReactElement;
  /*
    Set on a divider section drawn over a photo, so the photo shows through.
  */
  isJoinedDivider?: boolean;
  /*
    Stamp each block's outermost element with its id — analysis renders only.
  */
  isBlockAnnotated: boolean;
  /*
    Desktop width in pixels of the box this block sits in: the content width
    less every enclosing section, row and column padding, with a column's
    share of its row applied. Undefined above the first section.
  */
  availableWidth?: number;
  /*
    For a column of a row that stacks on phones: how it behaves there (see
    ./mobile). Unset for every other block.
  */
  mobileRole?: MobileColumnRole;
  /*
    For a column: the row it sits in, which decides its gutter (see
    resolveColumnStylesInRow). Unset for every other block, a row nested in
    a column included.
  */
  parentRow?: EmailTreeNode;
}

/*
  The width left inside a box once its own horizontal padding is taken off.
*/
function innerWidth(outerWidth: number, padding: { paddingLeft: number; paddingRight: number }): number {
  return outerWidth - padding.paddingLeft - padding.paddingRight;
}

/*
  The section block just before `index` among siblings, if both are sections.
*/
export function previousSectionOf(siblings: readonly EmailTreeNode[], index: number): SectionBlock | undefined {
  const previous = index > 0 ? siblings[index - 1]?.block : undefined;
  return previous?.type === "section" && siblings[index]?.block.type === "section" ? previous : undefined;
}

/*
  The width a child of `node` is laid out in. A section's children get its
  content width inside its padding; a row's columns split the row's inner
  width by their percentage (or equally); a column's leaves get the
  column's inner width. Leaves have no children. Exported so the editor
  canvas, which walks the same tree, sizes blocks exactly as the email does.
*/
export function resolveChildAvailableWidth({
  node,
  child,
  globals,
  previousSection,
  availableWidth,
  parentRow,
}: {
  node: EmailTreeNode;
  child: EmailTreeNode;
  globals: GlobalStyles | undefined;
  previousSection?: SectionBlock;
  availableWidth: number | undefined;
  parentRow?: EmailTreeNode;
}): number | undefined {
  const { block } = node;
  switch (block.type) {
    case "section": {
      const styles = resolveSectionStylesInFlow({ globals, section: block, previousSection });
      return innerWidth(styles.contentWidth, styles);
    }
    case "row": {
      if (availableWidth === undefined || child.block.type !== "column") {
        return undefined;
      }
      const columnCount = node.children.filter((sibling) => sibling.block.type === "column").length;
      const rowStyles = resolveBlockStyles(globals, block);
      /*
        A row's own gap is spacer cells between its columns, so it comes off
        the width the columns share.
      */
      const gapWidth = (rowStyles.gap ?? 0) * Math.max(columnCount - 1, 0);
      const rowWidth = innerWidth(availableWidth, rowStyles) - gapWidth;
      const { width, widthPercent } = child.block.properties;
      if (typeof width === "number") {
        return Math.min(width, rowWidth);
      }
      const share = widthPercent ?? 100 / Math.max(columnCount, 1);
      return (rowWidth * share) / 100;
    }
    case "column": {
      if (availableWidth === undefined) {
        return undefined;
      }
      const columnStyles =
        parentRow === undefined
          ? resolveBlockStyles(globals, block)
          : resolveColumnStylesInRow({ globals, row: parentRow, column: block });
      return innerWidth(availableWidth, columnStyles);
    }
    default:
      return availableWidth;
  }
}

function renderTreeNode({
  node,
  globals,
  isBlockAnnotated,
  previousSection,
  availableWidth,
  mobileRole,
  parentRow,
  isInFitColumn = false,
  topEdge,
  bottomEdge,
  isJoinedDivider = false,
}: RenderTreeNodeOptions): ReactElement {
  const { block } = node;
  /*
    A column's padding includes its gutter, which only the row can decide;
    a column rendered without its row (never in a real tree) gets none.
  */
  const columnStyles =
    block.type === "column"
      ? parentRow === undefined
        ? resolveBlockStyles(globals, block)
        : resolveColumnStylesInRow({ globals, row: parentRow, column: block })
      : undefined;
  /*
    A section on a band or inverse surface hands its children globals
    recolored for that surface; every other block passes its globals through.
  */
  const childGlobals = block.type === "section" ? resolveSurfaceGlobals({ globals, section: block }) : globals;
  /*
    The bottom padding a stacked column already closes on: its own, plus its
    last block's. A column ending on a padded button needs no extra gap.
  */
  function trailingInsetOf(column: EmailTreeNode): number {
    if (column.block.type !== "column" || block.type !== "row") {
      return 0;
    }
    const ownInset = resolveColumnStylesInRow({ globals, row: node, column: column.block }).paddingBottom;
    const lastChild = column.children.at(-1);
    const lastStyles = lastChild === undefined ? undefined : resolveBlockStyles(globals, lastChild.block);
    const lastInset =
      lastStyles !== undefined && "paddingBottom" in lastStyles && typeof lastStyles.paddingBottom === "number"
        ? lastStyles.paddingBottom
        : 0;
    return ownInset + lastInset;
  }
  const isStackingRow = block.type === "row" && shouldStackRowOnMobile(node, phoneRowWidthPx(availableWidth));
  const mobileRoles = isStackingRow ? mobileColumnRoles(node, trailingInsetOf) : undefined;
  const children = node.children.map((child, index) =>
    renderTreeNode({
      node: child,
      globals: childGlobals,
      isBlockAnnotated,
      previousSection: previousSectionOf(node.children, index),
      availableWidth: resolveChildAvailableWidth({ node, child, globals, previousSection, availableWidth, parentRow }),
      mobileRole: mobileRoles?.get(child.block.id),
      parentRow: block.type === "row" ? node : undefined,
      isInFitColumn: block.type === "column" ? block.properties.width === "fit" : isInFitColumn,
    }),
  );
  /*
    Off by default, so the email a subscriber receives is unchanged. On, this
    stamps every block's outermost element with its id — the correspondence
    the pre-send compatibility check needs to turn an HTML-level finding into
    a block-level one. See BLOCK_ANNOTATION_ATTRIBUTE in ./blocks/shared.
  */
  const annotation = buildBlockAnnotation(isBlockAnnotated ? block.id : undefined);

  switch (block.type) {
    case "section": {
      const sectionStyles = resolveSectionStylesInFlow({ globals, section: block, previousSection });
      return (
        <SectionBlockView
          key={block.id}
          annotation={annotation}
          block={block}
          resolvedStyles={isJoinedDivider ? resolveJoinedDividerStyles(sectionStyles) : sectionStyles}
          topEdge={topEdge}
          bottomEdge={bottomEdge}
        >
          {children}
        </SectionBlockView>
      );
    }
    case "row":
      return (
        <RowBlockView
          key={block.id}
          annotation={annotation}
          block={block}
          resolvedStyles={resolveBlockStyles(globals, block)}
          shouldStackOnMobile={isStackingRow}
          shouldShrinkToContent={getShouldShrinkRowToContent(node.children.map((child) => child.block))}
          fixedGroupWidth={getFixedRowGroupWidth({
            columns: node.children
              .map((child) => child.block)
              .filter((child) => child.type === "column")
              .map((column) => resolveColumnStylesInRow({ globals, row: node, column })),
            gap: block.properties.gap,
          })}
        >
          {children}
        </RowBlockView>
      );
    case "column":
      return (
        <ColumnBlockView
          key={block.id}
          annotation={annotation}
          block={block}
          resolvedStyles={columnStyles ?? resolveBlockStyles(globals, block)}
          mobileRole={mobileRole}
        >
          {children}
        </ColumnBlockView>
      );
    case "text":
      return (
        <TextBlockView
          key={block.id}
          annotation={annotation}
          block={block}
          resolvedStyles={resolveBlockStyles(globals, block)}
          shouldKeepWordsWhole={isInFitColumn}
        />
      );
    case "button":
      return (
        <ButtonBlockView key={block.id} annotation={annotation} block={block} resolvedStyles={resolveBlockStyles(globals, block)} />
      );
    case "image":
      return (
        <ImageBlockView
          key={block.id}
          annotation={annotation}
          block={block}
          resolvedStyles={resolveBlockStyles(globals, block)}
          availableWidth={availableWidth}
        />
      );
    case "divider":
      return (
        <DividerBlockView
          key={block.id}
          annotation={annotation}
          block={block}
          resolvedStyles={resolveBlockStyles(globals, block)}
          availableWidth={availableWidth}
        />
      );
    case "link":
      return (
        <LinkBlockView key={block.id} annotation={annotation} block={block} resolvedStyles={resolveBlockStyles(globals, block)} />
      );
    case "code":
      return (
        <CodeBlockView key={block.id} annotation={annotation} block={block} resolvedStyles={resolveBlockStyles(globals, block)} />
      );
    case "spacer":
      return (
        <SpacerBlockView key={block.id} annotation={annotation} block={block} resolvedStyles={resolveBlockStyles(globals, block)} />
      );
    case "root":
      throw new Error(
        `renderTreeNode: unexpected nested root block "${block.id}" — the root is rendered by renderToReactEmail`,
      );
  }
}

/*
  Render a flat email document to a React Email element tree.

  Validates referential integrity first and throws DocumentIntegrityError
  (with the structured error list) on failure, then inflates and traverses:
  root → Html/Head/Body (emailBackgroundColor) → per-section full-width band
  + centered Container (contentWidth) → rows/columns/leaves.
*/
export interface RenderToReactEmailOptions {
  /*
    Stamp every block's outermost element with `data-flock-block-id`.

    ANALYSIS ONLY. The pre-send compatibility check renders a second,
    throwaway copy of the email with this on so it can trace a finding about
    a `<td>` back to the block that produced it; the render that becomes the
    message never sets it, and so never carries the attribute. Default false.
  */
  isBlockAnnotated?: boolean;
  /*
    The email's subject line, also emitted as the document `<title>` inside
    `<Head>` — a `<title>` is an accessibility requirement React Email leaves
    to the caller.

    Rendered only when present and non-empty after trimming; an absent, empty,
    or whitespace-only value leaves `<Head>` exactly as it is by default (the
    two React Email meta tags, no `<title>`), keeping the output byte-identical
    to a render that never knew about a subject.
  */
  subject?: string;
  /**
   * Preheader text — the preview a client shows next to the subject in the
   * inbox list, rendered through React Email's `<Preview>`.
   *
   * Rendered only when present and non-empty after trimming. `<Preview>` is not
   * free: it stamps a hidden preheader div plus a run of padding characters
   * into the body, so an absent, empty, or whitespace-only value emits no
   * `<Preview>` at all, leaving today's output byte-identical.
   *
   * `<Preview>` defaults to also emitting its own `<title>`; that is switched
   * off here (`useTitleTag={false}`) so {@link subject} stays the single source
   * of the document title and the two can be set together without producing a
   * duplicate `<title>`.
   */
  previewText?: string;
}

/*
  The head entries for the document's web fonts: a stylesheet link for a
  stylesheet address, an @font-face rule for a font file. Nothing at all
  for a document without web fonts, so its head is unchanged.
*/
export function buildWebFontHead(webFonts: readonly WebFont[] | undefined): { stylesheets: string[]; fontFaces: string | undefined } {
  const fonts = (webFonts ?? []).filter((font) => webFontSchema.safeParse(font).success);
  const isFontFile = (url: string) => /\.(?:woff2?|ttf|otf)(?:[?#]|$)/i.test(new URL(url).pathname);
  const stylesheets = [...new Set(fonts.filter((font) => !isFontFile(font.url)).map((font) => font.url))];
  const formatOf = (url: string) => {
    const extension = /\.(woff2?|ttf|otf)(?:[?#]|$)/i.exec(new URL(url).pathname)?.[1]?.toLowerCase();
    return extension === "ttf" ? "truetype" : extension === "otf" ? "opentype" : extension;
  };
  const faces = fonts
    .filter((font) => isFontFile(font.url))
    .map(
      (font) =>
        `@font-face{font-family:'${font.family}';src:url('${font.url}') format('${formatOf(font.url)}');font-weight:${font.weight ?? "normal"};font-style:${font.style ?? "normal"};}`,
    );
  return { stylesheets, fontFaces: faces.length === 0 ? undefined : faces.join("") };
}

export function renderToReactEmail(
  storedDocument: EmailDocument,
  options: RenderToReactEmailOptions = {},
): ReactElement {
  const integrity = checkDocumentIntegrity(storedDocument);
  if (!integrity.isValid) {
    throw new DocumentIntegrityError(integrity.errors);
  }
  /*
    Component instances render as the blocks they stand for (the same
    object back for a document without components).
  */
  const document = expandComponentInstances(storedDocument);

  /*
    Empty columns are editor drop zones, never email content: strip them
    (and any row they leave empty) before anything is rendered.
  */
  /*
    A fill-row image an agent switched on has no measured ratio yet; it is
    shown at the estimated one (./estimate-fill-row) until the editor
    measures the row.
  */
  const tree = inflate(
    suppressHairlinesAtShapedDividers(stripEmptyColumnSlots(withEstimatedFillRowRatios(document))),
  );
  const globals = tree.block.properties.globals;
  const rootStyles = resolveBlockStyles(globals, tree.block);

  const subject = options.subject?.trim();
  const previewText = options.previewText?.trim();
  /*
    Phone rules (stacked rows, stepped-down display type). Absent when the
    document needs none, so the head is then exactly what it always was.
  */
  const mobileStyles = buildMobileStyles(tree);
  const photoSeams = findPhotoSeams(tree.children);
  const isBlockAnnotated = options.isBlockAnnotated ?? false;
  const renderEdge = (edge: EmailTreeNode | undefined): ReactElement | undefined =>
    edge === undefined ? undefined : renderTreeNode({ node: edge, globals, isBlockAnnotated, isJoinedDivider: true });
  const webFonts = buildWebFontHead(tree.block.properties.webFonts);

  return (
    <Html lang="en">
      <Head>
        {subject ? <title>{subject}</title> : null}
        {webFonts.stylesheets.map((href) => (
          <link key={href} rel="stylesheet" href={href} />
        ))}
        {webFonts.fontFaces === undefined ? null : <style dangerouslySetInnerHTML={{ __html: webFonts.fontFaces }} />}
        {mobileStyles === undefined ? null : <style dangerouslySetInnerHTML={{ __html: mobileStyles }} />}
      </Head>
      {previewText ? <Preview useTitleTag={false}>{previewText}</Preview> : null}
      <Body style={{ backgroundColor: rootStyles.emailBackgroundColor, margin: 0, padding: 0 }}>
        {tree.children.map((child, index) => {
          if (photoSeams.joinedDividerIds.has(child.block.id)) {
            return null;
          }
          const edges = photoSeams.edgesBySectionId.get(child.block.id);
          return renderTreeNode({
            node: child,
            globals,
            isBlockAnnotated,
            previousSection: previousSectionOf(tree.children, index),
            topEdge: renderEdge(edges?.top),
            bottomEdge: renderEdge(edges?.bottom),
          });
        })}
      </Body>
    </Html>
  );
}
