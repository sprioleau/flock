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

/*
  Level 2: the same document in fewer tokens, behind FLOCK_MARKUP_LEVEL=2.
  See level2/view.ts for the format and level2/translate.ts for how what the
  model writes against it becomes an ordinary level 1 script.
*/
export {
  toMarkupLevel2,
  blockToMarkupLevel2,
  buildMarkupLevel2Context,
  formatMarkupLevel2Header,
} from "./level2/view";
export type { MarkupLevel2Context, MarkupLevel2View, NamedStyle } from "./level2/view";
export {
  translateLevel2Script,
  compileEditScriptLevel2,
  fromMarkupLevel2,
  expandLevel2Document,
} from "./level2/translate";
export type { TranslateLevel2Result } from "./level2/translate";
export { verifyMarkupLevel2 } from "./level2/verify";
export { resolveAliasReference } from "./level2/aliases";
export { MARKUP_LEVELS, DEFAULT_MARKUP_LEVEL, parseMarkupLevel } from "./level2/level";
export type { MarkupLevel } from "./level2/level";
export { EDIT_GRAMMAR_LEVEL_2, PROPERTY_SHEET_LEVEL_2 } from "./level2/grammar";

/*
  Component instances (see components.ts). The views and the edit script
  always understand them; the grammar that teaches them is added only when
  the document needs it (getShouldTeachComponents).
*/
export { COMPONENT_GRAMMAR, COMPONENT_GRAMMAR_LEVEL_2, getEditGrammar } from "./component-grammar";
export { COMPONENT_EDIT_VERBS } from "./edit-script";
export { USE_TAG, COMPONENT_TAG, resolveAddress } from "./components";
export type { ResolvedAddress } from "./components";
