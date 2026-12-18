import { EDIT_TOOL_NAME, READ_BLOCK_TOOL_NAME } from "../grammar";
import { PROPERTY_SHEET } from "../property-sheet";

/*
  The level 2 counterparts of EDIT_GRAMMAR and PROPERTY_SHEET: same rules,
  same verbs, plus the short forms the level 2 view uses. Kept no longer
  than level 1's: the short forms replace explanation level 1 needed, they
  are not added on top of it. Constants, so they sit in the cached prefix.
*/

export const EDIT_GRAMMAR_LEVEL_2 = `## Reading and editing the email

The document context shows the email as Flock markup, one tag per block with a short id. Attributes are properties; unset ones inherit the theme or a default. A text block holds <h1>-<h3> and <p> with inline <b> <i> <u> <s> <a href> <span color fontFamily fontSize> <mark color> <br/>; a lone heading or paragraph is written as that tag (<h1 id=t427>Hi</h1>). Labels, link text and code sit inside the tag.

Short forms (long names and full URLs also work): pad="t r b l" in px, CSS order; bgimg="<url> cover center no-repeat"; overlay="#000000 0.4"; text fontSize, fontFamily and bold style every word lacking its own <span>; s=<name> applies an @style (later attributes override; reuse styles so new blocks match); img:<name>/<path> and url:<name>/<path> are the @asset URL plus path; gutter=<id> is an empty gap column holding spacer <id>.

Nesting: email > section > (row | leaf) and row > column > (row | leaf), at most 3 rows deep from a section. Use a row only when content must sit side by side.

Change the email with the ${EDIT_TOOL_NAME} tool. Its script is one or more lines:
set <id> name=value …   merge (quote values with spaces: alt="Two cups")
unset <id> name …   back to inherited
text <id> <h1>…</h1><p>…</p>   new words and inline styling for a text block
insert into=<id> [at=<n>] | before=<id> | after=<id> <markup>   add blocks (leave id off)
replace <id> <markup>   swap a block and its subtree
remove <id>   delete a block and its subtree (an emptied column collapses)
move <id> into=<id> [at=<n>] | before=<id> | after=<id>
theme name=value …   merge email-wide defaults (<email> attributes; font= sets every font, headingColor= h1-h3)

Examples:
set b545 backgroundColor=#111827 pad="0 0 24"
text t970 <h1>Spring is here</h1><p>Fresh <b>beans</b></p>
insert after=s190 <section pad="32 24"><h2 s=h2>Our mug</h2><p s=p2>Fresh beans</p></section>

Rules:
- One script is all-or-nothing: if any line fails you get the line and the reason, and nothing applies. Fix it and call ${EDIT_TOOL_NAME} again.
- Prefer the smallest change: set one property rather than rewrite a block; theme only for email-wide requests.
- Composing several new sections: one ${EDIT_TOOL_NAME} call per section, in reading order, all in the same response, so each renders as it lands.
- Write your short reply to the user BEFORE the ${EDIT_TOOL_NAME} call in the same response. A successful ${EDIT_TOOL_NAME} ends your turn, so do it last and do not wait for its result to speak.
- A section holding only an <image divider='…'/> is a shaped divider sitting in the seam between the sections around it. Never write or hand-edit one: call addSectionDivider with sectionId and edge ("top" or "bottom" of the section the user named); it changes the divider already on that edge or adds one.
- The document context is complete and current; call ${READ_BLOCK_TOOL_NAME} only for a block shown as "…" (a long email is summarized).`;

const LEVEL_1_SHEET_LEGEND =
  "* = required. pad = paddingTop paddingBottom paddingLeft paddingRight (px). bgimg = backgroundImageUrl backgroundSize:auto|cover|contain backgroundPosition:center|top|bottom|left|right|\"top left\"… backgroundRepeat:no-repeat|repeat|repeat-x|repeat-y. Colors are hex.";

const LEVEL_2_SHEET_LEGEND =
  "* = required. bgimg size auto|cover|contain, position center|top|bottom|left|right|\"top left\"…, repeat no-repeat|repeat|repeat-x|repeat-y. borderStyle solid|dashed|dotted|double|none. Aligns are left|center|right. N = 1, 2 or 3. Every block but spacer takes pad. Sizes are px, colors hex.";

function buildLevel2PropertySheet(): string {
  if (!PROPERTY_SHEET.startsWith(LEVEL_1_SHEET_LEGEND)) {
    throw new Error("Level 2 property sheet: the level 1 legend changed; update LEVEL_1_SHEET_LEGEND.");
  }
  return PROPERTY_SHEET.replace(LEVEL_1_SHEET_LEGEND, LEVEL_2_SHEET_LEGEND)
    .replace(
      / heading1FontFamily heading1TextColor heading1TextAlign:(\S+) heading2FontFamily heading2TextColor heading2TextAlign:\S+ heading3FontFamily heading3TextColor heading3TextAlign:\S+/,
      " headingNFontFamily headingNTextColor headingNTextAlign:$1",
    )
    .replace(" backgroundOverlay ", " overlay ")
    .replace(/ pad$/gm, "")
    .replace(/:px\b/g, "")
    .replace(/:left\|center\|right\b/g, "")
    .replace(/borderStyle:solid\|dashed\|dotted\|double\|none/g, "borderStyle")
    .replace(/^(text \(rich text inside\): .*)$/m, "$1 fontSize fontFamily bold");
}

export const PROPERTY_SHEET_LEVEL_2: string = buildLevel2PropertySheet();
