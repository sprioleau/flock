/*
  The prompt text that teaches the model to read and write the email as
  markup. A constant: it sits in the cached prompt prefix.
*/

export const EDIT_TOOL_NAME = "edit";
export const READ_BLOCK_TOOL_NAME = "getBlock";

export const EDIT_GRAMMAR = `## Reading and editing the email

The document context shows the email as Flock markup: one tag per block (<email> <section> <row> <column> <text> <button> <image> <divider> <link> <code> <spacer>), each with its id. Attributes are the block's properties by their exact names. A missing property inherits the email defaults, so only overrides appear. A text block holds <h1>-<h3> and <p> with inline <b> <i> <u> <s> <a href> <span color fontFamily fontSize> <mark color> <br/>. A button's label, a link's text and a code block's code sit inside the tag.

Nesting: email > section > (row | leaf) and row > column > (row | leaf), at most 3 rows deep from a section. Use a row only when content must sit side by side.

Change the email with the ${EDIT_TOOL_NAME} tool. Its script is one or more lines:
set <id> name=value …            merge properties (quote values with spaces: alt="Two cups")
unset <id> name …                remove properties so they inherit again
text <id> <h1>…</h1><p>…</p>     replace a text block's words and inline styling
insert into=<id> [at=<n>] <markup>   add blocks (ids are made for you; leave id off)
insert before=<id> <markup>      or after=<id>
replace <id> <markup>            swap a block and its subtree in place
remove <id>                      delete a block and its subtree (an emptied column collapses)
move <id> into=<id> [at=<n>]     or before=<id> / after=<id>
theme name=value …               merge email-wide defaults (the <email> attributes)

Examples:
set btn_prim backgroundColor=#111827 borderRadius=0
text txt_lead <h1>Spring is here</h1><p>Fresh beans, <b>roasted Tuesday</b>.</p>
insert after=sec_hero <section><row><column><image src="https://…" alt="Mug" /></column><column><text><p>Our mug</p></text></column></row></section>

Rules:
- One script is all-or-nothing: if any line fails you get the line and the reason, and nothing applies. Fix it and call ${EDIT_TOOL_NAME} again.
- Prefer the smallest change: set one property rather than rewrite a block; theme only for email-wide requests.
- Composing several new sections: one ${EDIT_TOOL_NAME} call per section, in reading order, all in the same response, so each renders as it lands.
- Write your short reply to the user BEFORE the ${EDIT_TOOL_NAME} call in the same response. A successful ${EDIT_TOOL_NAME} ends your turn, so do it last and do not wait for its result to speak.
- A section holding only an <image divider='…'/> is a shaped divider sitting in the seam between the sections around it. Never write or hand-edit one: call addSectionDivider with sectionId and edge ("top" or "bottom" of the section the user named); it changes the divider already on that edge or adds one.
- The document context is complete and current; call ${READ_BLOCK_TOOL_NAME} only for a block shown as "…" (a long email is summarized).`;
