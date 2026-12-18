import { Fragment, type ReactNode } from "react";
import { Column, Heading, Link, Row, Text } from "react-email";
import type { TextBlock } from "../../schema/blocks";
import type { TextAlign } from "../../schema/globals";
import type { InlineNode, TextMark, TextNode } from "../../schema/text";
import { textTypographyStyle, type ResolvedTextNodeStyles, type ResolvedTextStyles } from "../styles";
import { displayFontClass } from "../mobile";
import {
  blockPaddingStyle,
  HEADING_FONT_SIZES,
  PARAGRAPH_LINE_HEIGHT_PX,
  SIZED_RUN_LINE_HEIGHT,
  type BlockAnnotation,
} from "./shared";

export interface TextBlockViewProps {
  block: TextBlock;
  resolvedStyles: ResolvedTextStyles;
  /*
    Analysis-only stamp carrying this block's id onto the outermost element.
    Empty (and therefore absent from the HTML) on every ordinary render —
    see BLOCK_ANNOTATION_ATTRIBUTE in ./shared.
  */
  annotation?: BlockAnnotation;
  /*
    Set inside a column sized to fit its content: breaking words there would
    let the cell shrink below its text, so words stay whole.
  */
  shouldKeepWordsWhole?: boolean;
}

/*
  Wrap a text run in email-safe inline elements, innermost-first in mark
  order: bold → <strong>, italic → <em>, underline/strike → styled <span>
  (text-decoration inherits through nesting, so both can apply), link →
  <Link> colored by globals.linkTextColor, textStyle → <span> carrying the
  span-level typography (font-family / color / font-size) as plain inline
  CSS, highlight → <span> with an inline background-color. Everything stays
  on span/anchor elements with inline styles only — the email-safe subset.
*/
/*
  True when a run of this size would overflow the paragraph's fixed line
  (see SIZED_RUN_LINE_HEIGHT).
*/
function needsOwnLineHeight(fontSize: string): boolean {
  const match = /^(\d+)px$/.exec(fontSize);
  return match !== null && Number(match[1]) * SIZED_RUN_LINE_HEIGHT > PARAGRAPH_LINE_HEIGHT_PX;
}

/*
  `isFixedLine`: the runs sit in a paragraph on its fixed 24px line (no block
  line height), so oversized runs need their own line height.
*/
interface InlineRenderOptions {
  linkTextColor: string;
  isFixedLine: boolean;
}

function applyMarks(node: TextNode, { linkTextColor, isFixedLine }: InlineRenderOptions): ReactNode {
  return (node.marks ?? []).reduce<ReactNode>((content, mark: TextMark) => {
    switch (mark.type) {
      case "bold":
        return <strong>{content}</strong>;
      case "italic":
        return <em>{content}</em>;
      case "underline":
        return <span style={{ textDecoration: "underline" }}>{content}</span>;
      case "strike":
        return <span style={{ textDecoration: "line-through" }}>{content}</span>;
      case "textStyle": {
        const { fontFamily, color, fontSize } = mark.attrs;
        /*
          Display sizes carry a class the head's phone rule steps down (see
          ../mobile). Smaller runs render exactly as they always have.
        */
        const displayClass = fontSize === undefined ? undefined : displayFontClass(fontSize);
        return (
          <span
            {...(displayClass === undefined ? {} : { className: displayClass })}
            style={{
              ...(fontFamily !== undefined ? { fontFamily } : {}),
              ...(color !== undefined ? { color } : {}),
              ...(fontSize !== undefined ? { fontSize } : {}),
              ...(isFixedLine && fontSize !== undefined && needsOwnLineHeight(fontSize)
                ? { lineHeight: String(SIZED_RUN_LINE_HEIGHT) }
                : {}),
            }}
          >
            {content}
          </span>
        );
      }
      case "highlight":
        return <span style={{ backgroundColor: mark.attrs.color }}>{content}</span>;
      case "link":
        return (
          <Link
            href={mark.attrs.href}
            style={{ color: linkTextColor, textDecoration: "underline" }}
          >
            {content}
          </Link>
        );
    }
  }, node.text);
}

function renderInlineNodes(nodes: InlineNode[] | undefined, options: InlineRenderOptions): ReactNode[] {
  return (nodes ?? []).map((node, index) =>
    node.type === "hardBreak" ? (
      <br key={index} />
    ) : (
      <Fragment key={index}>{applyMarks(node, options)}</Fragment>
    ),
  );
}

/*
  text → the block's TextDoc walked node by node: heading nodes →
  <Heading as={h1|h2|h3}> styled from the level-matching heading globals,
  paragraphs → <Text> styled from the paragraph globals; both overridden by
  the block's own textColor/textAlign. Intra-block node margins are zeroed —
  vertical rhythm comes from block padding (text-block-model doctrine:
  spacing is block-level, the doc is content-only).
*/
export function TextBlockView({ block, resolvedStyles, annotation = {}, shouldKeepWordsWhole = false }: TextBlockViewProps) {
  /*
    Per-node alignment: a node's own attrs.textAlign (the only node-level
    style attribute) beats the resolved block/global alignment.
  */
  const nodeStyle = (styles: ResolvedTextNodeStyles, nodeTextAlign?: TextAlign) => ({
    fontFamily: styles.fontFamily,
    color: styles.textColor,
    textAlign: nodeTextAlign ?? styles.textAlign,
    /*
      Unbroken runs (long words, pasted tokens) must wrap inside the block
      instead of overflowing its edges. `wordWrap` is the email-safe classic
      (browsers alias it to overflow-wrap, so the canvas is covered too);
      `wordBreak` widens coverage across email clients.
    */
    ...(shouldKeepWordsWhole ? {} : { wordWrap: "break-word" as const, wordBreak: "break-word" as const }),
  });
  /*
    Block typography goes last so a set line height replaces the per-node
    default; unset fields emit nothing.
  */
  const typographyStyle = textTypographyStyle(resolvedStyles.typography);

  return (
    <Row {...annotation}>
      {/*
        The block background rides the wrapping <Column> (a td — the same
        email-safe surface the column and image blocks paint), so it fills
        the block's bounds, padding included: the callout treatment.
      */}
      <Column
        style={{
          ...(resolvedStyles.backgroundColor !== undefined
            ? { backgroundColor: resolvedStyles.backgroundColor }
            : {}),
          ...blockPaddingStyle(resolvedStyles),
        }}
      >
        {block.properties.text.content.map((node, index) => {
          if (node.type === "heading") {
            const { level } = node.attrs;
            return (
              <Heading
                key={index}
                as={`h${level}`}
                style={{
                  ...nodeStyle(resolvedStyles[`heading${level}`], node.attrs.textAlign),
                  fontSize: HEADING_FONT_SIZES[level],
                  lineHeight: "1.3",
                  fontWeight: "bold",
                  margin: 0,
                  ...typographyStyle,
                }}
              >
                {renderInlineNodes(node.content, { linkTextColor: resolvedStyles.linkTextColor, isFixedLine: false })}
              </Heading>
            );
          }
          return (
            <Text
              key={index}
              style={{
                ...nodeStyle(resolvedStyles.paragraph, node.attrs?.textAlign),
                marginTop: 0,
                marginBottom: 0,
                ...typographyStyle,
              }}
            >
              {/*
                An empty paragraph is a blank line. Margins are zeroed, so
                without a break it would collapse to nothing.
              */}
              {(node.content ?? []).length === 0
                ? <br />
                : renderInlineNodes(node.content, {
                    linkTextColor: resolvedStyles.linkTextColor,
                    isFixedLine: resolvedStyles.typography.lineHeight === undefined,
                  })}
            </Text>
          );
        })}
      </Column>
    </Row>
  );
}
