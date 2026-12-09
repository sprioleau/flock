/*
  @flock/markup — the email as compact HTML-shaped markup, for models.

  The JSON flat map stays the stored format and the SDK stays the authority.
  This package only gives the same tree a second, cheaper spelling:
  - toMarkup / blockToMarkup: what the model reads;
  - compileEditScript: what the model writes, compiled to ordinary SDK
    operations and checked against the document before anything applies;
  - PROPERTY_SHEET and EDIT_GRAMMAR: the prompt text that teaches both.
*/
export { toMarkup, blockToMarkup, fromMarkup, parseBlocks, parseTextBody, MarkupError } from "./markup";
export type { ToMarkupOptions, ParsedBlocks } from "./markup";
export {
  compileEditScript,
  formatEditScriptError,
  splitEditScript,
  EDIT_VERBS,
} from "./edit-script";
export type { CompileEditScriptResult, EditScriptError } from "./edit-script";
export { PROPERTY_SHEET } from "./property-sheet";
export { EDIT_GRAMMAR, EDIT_TOOL_NAME, READ_BLOCK_TOOL_NAME } from "./grammar";
