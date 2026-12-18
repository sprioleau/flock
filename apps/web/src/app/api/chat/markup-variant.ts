import { buildToolGuidance, generateDocumentOutline, SYSTEM_STATIC } from "@flock/agent";
import { BLOCK_ID_PREFIXES, createActionRegistry, parseBlockId, ROOT_BLOCK_ID, type EmailDocument } from "@flock/email-sdk";
import {
  EDIT_GRAMMAR,
  EDIT_GRAMMAR_LEVEL_2,
  EDIT_TOOL_NAME,
  PROPERTY_SHEET,
  PROPERTY_SHEET_LEVEL_2,
  READ_BLOCK_TOOL_NAME,
  blockToMarkup,
  blockToMarkupLevel2,
  buildMarkupLevel2Context,
  compileEditScript,
  formatMarkupLevel2Header,
  getEditGrammar,
  resolveAliasReference,
  toMarkup,
  toMarkupLevel2,
  translateLevel2Script,
  type MarkupLevel,
  type MarkupLevel2Context,
} from "@flock/markup";
import { asSchema, jsonSchema, tool, type JSONSchema7, type ModelMessage, type Tool, type ToolSet } from "ai";
import { z } from "zod";
import { unwrapStringifiedToolInput } from "./model-schema";
import { chatActionRegistry } from "./registry";
import { CHAT_SKILLS, LOAD_SKILL_TOOL_NAME, type ChatSkill } from "./skills";
import {
  DOCUMENT_CONTEXT_NOTE_MARKUP,
  HTML_IMPORT_REFINEMENT_NOTE,
  USER_FACING_CONDUCT_NOTE,
} from "./system-context";

/*
  The "markup" pipeline variant: the skills pipeline, with every block
  editing tool replaced by ONE `edit` tool whose input is a short script.

  Why: the JSON tools carried the whole block-property union in four
  separate schemas and one tool per operation, so most of each call's input
  tokens were tool declarations. Here the model reads the email as compact
  markup (@flock/markup), learns every property once from a generated
  property sheet in the cached prompt, and writes edit lines that compile to
  the same SDK operations the JSON tools produced. The SDK's Zod schemas and
  apply path are untouched, so nothing the document can hold is lost.

  Where the edit is applied: like every content tool, `edit` has no server
  execute. The browser compiles the script against its own document
  (compileEditScript, all-or-nothing) and dispatches the operations, exactly
  as it applies a JSON content tool call today.
*/

/*
  Block-editing tools the `edit` script replaces. They stay registered for
  the other variants and are simply never offered here.
*/
export const TOOLS_REPLACED_BY_EDIT: ReadonlySet<string> = new Set([
  "getBlockDetails",
  "updateText",
  "updateBlockProperties",
  "replaceBlockProperties",
  "updateDocumentSettings",
  "applyTheme",
  "styleTextSpan",
  "addBlock",
  "addSection",
  "restoreBlocks",
  "removeBlock",
  "moveBlock",
  "reorderChildren",
  "placeBlockBeside",
  "unplaceBlockBeside",
]);

export const MARKUP_CORE_TOOL_NAMES: readonly string[] = [
  EDIT_TOOL_NAME,
  READ_BLOCK_TOOL_NAME,
  "undo",
  "redo",
  "askForClarification",
];

/*
  The skills that remain once block editing moved into `edit`. Skills whose
  tools were all replaced disappear; the catalog and the cross-draft theme
  tool get descriptions that say what is left.
*/
const SKILL_DESCRIPTION_OVERRIDES: Readonly<Record<string, string>> = {
  layout:
    "Redesign the whole email in one call (rebuildEmail), add a prebuilt section from the section catalog (hero, footer, testimonials, product…) or propose section variations to choose from.",
  "brand-and-style": "Apply a theme to ANOTHER draft than the one being edited.",
};

/*
  Router cues for the markup variant. Every in-place change (copy, colors,
  links, backgrounds, spacing, moving or removing blocks, the email theme)
  is an `edit` call, a core tool, so those words no longer load a skill:
  a plain edit carries no skill tools and no skill text, and the declared
  tool set stays the same from turn to turn, which Gemini's implicit cache
  needs (it compares the tools first). A skill loads only for work its
  tools do: adding a catalog section or shaped divider, a redesign,
  finding or making images, previewing, reviewing or sending, other drafts
  and versions, panels. loadSkill stays on for anything these miss.

  Bare cues that used to fire on plain edits and are gone: "section",
  "header", "hero", "footer", "columns", "divider" (removing one is an
  edit), "link", "background", "colour", "font", "bold", "logo", "banner",
  "issue", "problem", "check", "improve", "draft", "open the".

  Moving or reordering whole sections does load layout: without its section
  catalog the model anchored a section move on the wrong neighbour in 6 of 9
  real-model runs, and with it 4 of 4 passed.
*/
const SKILL_CUE_OVERRIDES: Readonly<Record<string, RegExp>> = {
  "brand-and-style":
    /\b(other|another|every|all( of)?( my| the)?|each) drafts?\b|\bapply (this |the |my )?(theme|style|look) to\b/i,
  layout:
    /\b(re-?design\w*|rebuild\w*|revamp\w*|overhaul\w*|start over|from scratch|whole email|entire (email|draft)|variations?|catalog|templates?|slant(ed|s)?|wav(y|es?)|zigzags?|curved)\b|\b(add|insert|append|include|put|build|create)\b[^.?!:]{0,30}\b(sections?|testimonials?|dividers?)\b|\b(move|moving|reorder\w*|rearrang\w*|swap)\b[^.?!:]{0,40}\bsections?\b|\b(add|insert|append|include|build|create)\s+(a|an|another|one more)\s+(new\s+)?(hero|footer|header)\b/i,
  images:
    /\b(generate|create|draw|design|find|search|pick|choose|swap|replace|new|different|another|stock|make (me )?(a|an|some))\b[^.?!:]{0,30}\b(images?|photos?|photography|pictures?|illustrat\w*|graphics?|visuals?|artwork)\b|\b(asset library|my library|my assets|image library|photo library)\b/i,
  "review-and-send":
    /\b(send|sending|test email|preview|mobile|desktop|dark mode|review|suggest(ions?)?|inspect|proofread)\b/i,
  "drafts-and-versions":
    /\b(new|another|more|create|make|duplicate|copy|separate)\b[^.?!:]{0,20}\bdrafts?\b|\b(versions?|go back|revert)\b/i,
  workspace: /\b(agents?|personas?|panels?)\b/i,
};

export const MARKUP_SKILLS: readonly ChatSkill[] = CHAT_SKILLS.flatMap((skill) => {
  const toolNames = skill.toolNames.filter((name) => !TOOLS_REPLACED_BY_EDIT.has(name));
  if (toolNames.length === 0) return [];
  return [
    {
      ...skill,
      toolNames,
      description: SKILL_DESCRIPTION_OVERRIDES[skill.name] ?? skill.description,
      cue: SKILL_CUE_OVERRIDES[skill.name] ?? skill.cue,
    },
  ];
});

const markupSkillsByName = new Map(MARKUP_SKILLS.map((skill) => [skill.name, skill]));

function buildRegistrySlice(toolNames: readonly string[]) {
  return createActionRegistry(
    toolNames.flatMap((name) => {
      const action = chatActionRegistry.actionsByName.get(name);
      return action === undefined ? [] : [action];
    }),
  );
}

const MARKUP_SKILL_INSTRUCTIONS_BY_NAME = new Map(
  MARKUP_SKILLS.map((skill) => [
    skill.name,
    buildToolGuidance(buildRegistrySlice(skill.toolNames)).replace(
      "## Available tools",
      `## Skill: ${skill.name} (loaded; these tools are now available)`,
    ),
  ]),
);

/*
  ---------------------------------------------------------------------------
  Static prompt (cached prefix)
  ---------------------------------------------------------------------------
*/

/*
  SYSTEM_STATIC's document-model and operation sections describe the JSON
  flat map and the JSON tools; the markup grammar replaces both. Everything
  from "How far a request reaches" on (scope, other drafts, best practices)
  applies unchanged and is kept verbatim, with the two tool names it uses
  mapped to their markup spelling.
*/
const KEPT_SECTIONS_MARKER = "## How far a request reaches";

function buildMarkupStaticCore({ grammar, propertySheet }: { grammar: string; propertySheet: string }): string {
  const keptStart = SYSTEM_STATIC.indexOf(KEPT_SECTIONS_MARKER);
  if (keptStart === -1) {
    throw new Error("Markup prompt: SYSTEM_STATIC no longer has the section it keeps.");
  }
  const keptSections = SYSTEM_STATIC.slice(keptStart)
    .replace("(updateDocumentSettings)", "(theme)")
    .replace(
      "emit ONE tool call per section, in reading order (top to bottom), and put ALL of those calls in the SAME response",
      `emit ONE ${EDIT_TOOL_NAME} call per section (or one scaffoldSection call when a catalog template fits), in reading order (top to bottom), and put ALL of those calls in the SAME response`,
    );
  return [
    "You are Flock's email editing copilot. You edit a user's email design by calling tools. Never paste markup into your reply to the user; markup goes only into tool calls.",
    grammar,
    `## Properties by block type\n\n${propertySheet}`,
    keptSections,
  ].join("\n\n");
}

const MARKUP_SKILL_LIST = `## Skills

Your core tools (${EDIT_TOOL_NAME}, ${READ_BLOCK_TOOL_NAME}, undo, redo, askForClarification) make every change to the email you are on. For anything else, call ${LOAD_SKILL_TOOL_NAME} FIRST with every skill the request needs (one call, several names), then use the tools it turns on. Loaded skills are listed in the document context; never load one twice.

${MARKUP_SKILLS.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n")}`;

export const MARKUP_STATIC_INSTRUCTIONS: string = [
  buildMarkupStaticCore({ grammar: EDIT_GRAMMAR, propertySheet: PROPERTY_SHEET }),
  MARKUP_SKILL_LIST,
  USER_FACING_CONDUCT_NOTE,
  DOCUMENT_CONTEXT_NOTE_MARKUP,
  HTML_IMPORT_REFINEMENT_NOTE,
].join("\n\n");

/*
  The same prompt for level 2 markup (FLOCK_MARKUP_LEVEL=2): only the
  grammar and the property sheet differ.
*/
export const MARKUP_STATIC_INSTRUCTIONS_LEVEL_2: string = [
  buildMarkupStaticCore({ grammar: EDIT_GRAMMAR_LEVEL_2, propertySheet: PROPERTY_SHEET_LEVEL_2 }),
  MARKUP_SKILL_LIST,
  USER_FACING_CONDUCT_NOTE,
  DOCUMENT_CONTEXT_NOTE_MARKUP,
  HTML_IMPORT_REFINEMENT_NOTE,
].join("\n\n");

/*
  For a document that uses components or repeats a section worth
  converting (getShouldTeachComponents), the grammar also teaches components
  (packages/markup/src/component-grammar.ts). Built once per level, so the
  prompt stays a constant prefix; every other document gets the constants
  above untouched.
*/
const MARKUP_STATIC_INSTRUCTIONS_WITH_COMPONENTS: Readonly<Record<MarkupLevel, string>> = {
  1: [
    buildMarkupStaticCore({
      grammar: getEditGrammar({ level: 1, shouldTeachComponents: true }),
      propertySheet: PROPERTY_SHEET,
    }),
    MARKUP_SKILL_LIST,
    USER_FACING_CONDUCT_NOTE,
    DOCUMENT_CONTEXT_NOTE_MARKUP,
    HTML_IMPORT_REFINEMENT_NOTE,
  ].join("\n\n"),
  2: [
    buildMarkupStaticCore({
      grammar: getEditGrammar({ level: 2, shouldTeachComponents: true }),
      propertySheet: PROPERTY_SHEET_LEVEL_2,
    }),
    MARKUP_SKILL_LIST,
    USER_FACING_CONDUCT_NOTE,
    DOCUMENT_CONTEXT_NOTE_MARKUP,
    HTML_IMPORT_REFINEMENT_NOTE,
  ].join("\n\n"),
};

export function getMarkupStaticInstructions(
  level: MarkupLevel,
  { shouldTeachComponents = false }: { shouldTeachComponents?: boolean } = {},
): string {
  if (shouldTeachComponents) return MARKUP_STATIC_INSTRUCTIONS_WITH_COMPONENTS[level];
  return level === 2 ? MARKUP_STATIC_INSTRUCTIONS_LEVEL_2 : MARKUP_STATIC_INSTRUCTIONS;
}

/*
  ---------------------------------------------------------------------------
  Document context (fresh tokens)
  ---------------------------------------------------------------------------
*/

/*
  Above this many characters of markup (~4K tokens) the email is shown as
  the compressed outline instead, and the model reads blocks it needs with
  getBlock. Typical emails are well under it.
*/
export const MAX_INLINE_MARKUP_CHARACTERS = 16_000;

/*
  Swap the outline in an already-built document context for the full
  markup. Everything else in the context (selection, brand, saved sections,
  import report) is kept as built.
*/
export function withMarkupDocumentView({
  documentContext,
  doc,
  level = 1,
}: {
  documentContext: string;
  doc: EmailDocument;
  level?: MarkupLevel;
}): string {
  const outline = generateDocumentOutline({ doc });
  if (level === 2) {
    const { markup, context } = toMarkupLevel2(doc);
    /*
      A long email keeps the outline; the @style and @asset lines still go
      first so a block read with getBlock can be understood and edited.
    */
    const header = formatMarkupLevel2Header(context);
    const view = markup.length > MAX_INLINE_MARKUP_CHARACTERS ? [header, outline].filter(Boolean).join("\n") : markup;
    return documentContext.includes(outline) ? documentContext.replace(outline, () => view) : documentContext;
  }
  const markup = toMarkup(doc);
  if (markup.length > MAX_INLINE_MARKUP_CHARACTERS) return documentContext;
  return documentContext.includes(outline) ? documentContext.replace(outline, markup) : documentContext;
}

/*
  ---------------------------------------------------------------------------
  Tools
  ---------------------------------------------------------------------------
*/

export const editToolInputSchema = z.object({
  script: z.string().min(1).describe("Edit lines, as described under Reading and editing the email."),
});

const EDIT_TOOL_DESCRIPTION =
  "Change the email you are on with edit lines (set, unset, text, insert, replace, remove, move, theme). All-or-nothing.";

/*
  No execute: the browser compiles and applies the script (see the module
  header), then reports the outcome as the tool result.
*/
export function createEditTool(): Tool {
  return tool({
    description: EDIT_TOOL_DESCRIPTION,
    inputSchema: editToolInputSchema,
  });
}

/*
  The key a level 2 edit call keeps what the model wrote under. The browser
  compiles `script` (always level 1); history shows the model `asWritten`
  again (presentEditHistoryForLevel2), so its own earlier calls read in the
  spelling it uses.
*/
export const AS_WRITTEN_KEY = "asWritten";

/*
  The level 2 edit tool. Same declaration as level 1 (the JSON schema the
  model sees is identical); validation translates what the model wrote
  against the level 2 view into the level 1 script the browser compiles, so
  the browser, its compiler and the stored document never see level 2.

  Calls in one response are translated in order against the document as
  the earlier ones leave it, the way the browser will apply them.
*/
export function createLevel2EditTool(doc: EmailDocument): Tool {
  const context = buildMarkupLevel2Context(doc);
  let runningDoc = doc;
  /*
    Ids the model gives new blocks (g821) and the stored ids they became,
    shared by every call of the response.
  */
  const newIdsByWritten = new Map<string, string>();
  const inputSchema = editToolInputSchema.transform((input, transformContext) => {
    const translated = translateLevel2Script({ doc: runningDoc, script: input.script, context, newIdsByWritten });
    if (translated.problems.length > 0) {
      for (const problem of translated.problems) transformContext.addIssue({ code: "custom", message: problem });
      return z.NEVER;
    }
    const compiled = compileEditScript({ doc: runningDoc, script: translated.script });
    if (compiled.isOk) runningDoc = compiled.doc;
    return translated.script === input.script
      ? { script: translated.script }
      : { script: translated.script, [AS_WRITTEN_KEY]: input.script };
  });
  return tool({ description: EDIT_TOOL_DESCRIPTION, inputSchema });
}

export function createReadBlockTool(doc: EmailDocument, level: MarkupLevel = 1): Tool {
  const level2Context: MarkupLevel2Context | null = level === 2 ? buildMarkupLevel2Context(doc) : null;
  return tool({
    description: "Markup of one block and everything inside it.",
    inputSchema: z.object({ blockId: z.string().describe("The block's id.") }),
    execute: async ({ blockId }) => {
      const id =
        level2Context === null ? blockId : (resolveAliasReference({ aliases: level2Context.aliases, ref: blockId, doc }) ?? blockId);
      if (doc[id] === undefined) return { error: `No block has the id ${blockId}.` };
      return { markup: level === 2 ? blockToMarkupLevel2(doc, id) : blockToMarkup(doc, id) };
    },
  });
}

/*
  Level 2 ids in every other tool. The registry tools declare block ids in
  the level 1 shape (pattern ^sec_[a-z0-9]{4}$) and validate them that way,
  but level 2 only ever shows the model short ids, so it wrote sec_s607 or
  s607 and the call failed. At level 2 each id input is declared without
  the pattern and every value is read the way edit reads ids: a short id, a
  short id behind its level 1 prefix or a stored id. A value that names no
  block is refused with the ids that exist; a level 1 id passes as is (it
  may name a block an earlier call of this response created). Tools with no
  block id input are returned unchanged.
*/
const BLOCK_ID_PATTERN_MARKER = "_[a-z0-9]{4}";
const SHORT_ID_EXAMPLE_BY_TYPE: Readonly<Record<string, string>> = { section: "s607", image: "i214" };

interface IdInput {
  /*
    The block type the pattern allows, or null for any block.
  */
  blockType: string | null;
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readIdInput(node: unknown): IdInput | null {
  if (!isJsonObject(node) || typeof node.pattern !== "string" || !node.pattern.includes(BLOCK_ID_PATTERN_MARKER)) {
    return null;
  }
  const prefix = /^\^([a-z]{3})_/.exec(node.pattern)?.[1];
  const blockType = Object.entries(BLOCK_ID_PREFIXES).find(([, candidate]) => candidate === prefix)?.[0];
  return { blockType: blockType ?? null };
}

/*
  The declaration with id patterns taken out, and the id inputs it has by
  property name.
*/
function relaxIdPatterns(node: unknown, idInputs: Map<string, IdInput>): unknown {
  if (Array.isArray(node)) return node.map((item) => relaxIdPatterns(item, idInputs));
  if (!isJsonObject(node)) return node;
  const relaxed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key !== "properties" || !isJsonObject(value)) {
      relaxed[key] = relaxIdPatterns(value, idInputs);
      continue;
    }
    relaxed[key] = Object.fromEntries(
      Object.entries(value).map(([name, property]) => {
        const idInput = readIdInput(property);
        if (idInput === null) return [name, relaxIdPatterns(property, idInputs)];
        idInputs.set(name, idInput);
        const rest = Object.fromEntries(Object.entries(property as Record<string, unknown>).filter(([key]) => key !== "pattern"));
        const example = SHORT_ID_EXAMPLE_BY_TYPE[idInput.blockType ?? ""] ?? "t427";
        const description = `${typeof rest.description === "string" ? `${rest.description} ` : ""}Use the id shown in the email (e.g. ${example}).`;
        return [name, { ...rest, description }];
      }),
    );
  }
  return relaxed;
}

function listValidIds({ doc, blockType }: { doc: EmailDocument; blockType: string | null }): string {
  const { aliases } = buildMarkupLevel2Context(doc);
  const ids =
    blockType === "section"
      ? (doc[ROOT_BLOCK_ID]?.childrenIds ?? [])
      : blockType === null
        ? []
        : Object.values(doc).flatMap((block) => (block.type === blockType ? [block.id] : []));
  if (ids.length === 0) return "Use an id shown in the email.";
  return `The ${blockType} ids in this email are: ${ids.map((id) => aliases.aliasById.get(id) ?? id).join(", ")}.`;
}

function translateIdInputs({
  value,
  idInputs,
  doc,
  context,
  problems,
}: {
  value: unknown;
  idInputs: ReadonlyMap<string, IdInput>;
  doc: EmailDocument;
  context: MarkupLevel2Context;
  problems: string[];
}): unknown {
  if (Array.isArray(value)) return value.map((item) => translateIdInputs({ value: item, idInputs, doc, context, problems }));
  if (!isJsonObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => {
      const idInput = idInputs.get(name);
      if (idInput === undefined || typeof item !== "string") {
        return [name, translateIdInputs({ value: item, idInputs, doc, context, problems })];
      }
      const resolved = resolveAliasReference({ aliases: context.aliases, ref: item, doc });
      if (resolved !== undefined) return [name, resolved];
      if (parseBlockId(item) !== null) return [name, item];
      problems.push(`${name} ${item} is not a block in this email. ${listValidIds({ doc, blockType: idInput.blockType })}`);
      return [name, item];
    }),
  );
}

function withLevel2BlockIds({ definition, doc, context }: { definition: Tool; doc: EmailDocument; context: MarkupLevel2Context }): Tool {
  const schema = asSchema(definition.inputSchema);
  const declared = schema.jsonSchema;
  if (!isJsonObject(declared) || typeof (declared as { then?: unknown }).then === "function") return definition;
  const idInputs = new Map<string, IdInput>();
  const relaxed = relaxIdPatterns(declared, idInputs) as JSONSchema7;
  if (idInputs.size === 0) return definition;
  const inputSchema = jsonSchema(relaxed, {
    validate: async (value) => {
      const problems: string[] = [];
      const translated = translateIdInputs({ value: unwrapStringifiedToolInput(value), idInputs, doc, context, problems });
      if (problems.length > 0) return { success: false, error: new Error(problems.join(" ")) };
      if (schema.validate === undefined) return { success: true, value: translated };
      return schema.validate(translated);
    },
  });
  return { ...definition, inputSchema } as Tool;
}

export function withLevel2BlockIdInputs<TOOLS extends ToolSet>({ tools, doc }: { tools: TOOLS; doc: EmailDocument }): TOOLS {
  const context = buildMarkupLevel2Context(doc);
  return Object.fromEntries(
    Object.entries(tools).map(([name, definition]) => [name, withLevel2BlockIds({ definition, doc, context })]),
  ) as TOOLS;
}

/*
  Level 2 history: an edit call the model wrote at level 2 is replayed as
  the model wrote it, not as the level 1 script the browser ran. Every
  other message is returned as is (by identity when nothing changes).
*/
export function presentEditHistoryForLevel2(messages: readonly ModelMessage[]): ModelMessage[] {
  return messages.map((message) => {
    if (message.role !== "assistant" || typeof message.content === "string") return message;
    let isChanged = false;
    const content = message.content.map((part) => {
      if (part.type !== "tool-call" || part.toolName !== EDIT_TOOL_NAME) return part;
      const input = part.input as Record<string, unknown> | undefined;
      const asWritten = input?.[AS_WRITTEN_KEY];
      if (typeof asWritten !== "string") return part;
      isChanged = true;
      return { ...part, input: { script: asWritten } };
    });
    return isChanged ? { ...message, content } : message;
  });
}

/*
  ---------------------------------------------------------------------------
  Skill loading (same contract as skills.ts, over MARKUP_SKILLS)
  ---------------------------------------------------------------------------
*/

function getMessageText(message: ModelMessage): string {
  if (typeof message.content === "string") return message.content;
  return message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
}

export function routeMarkupSkills(messages: readonly ModelMessage[]): string[] {
  const latestUserMessage = messages.findLast((message) => message.role === "user");
  if (latestUserMessage === undefined) return [];
  const text = getMessageText(latestUserMessage);
  return MARKUP_SKILLS.filter((skill) => skill.cue.test(text)).map((skill) => skill.name);
}

export function getMarkupSkillsLoadedByToolCalls(messages: readonly ModelMessage[]): string[] {
  const loaded = new Set<string>();
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type !== "tool-call" || part.toolName !== LOAD_SKILL_TOOL_NAME) continue;
      const input = part.input as { names?: unknown } | undefined;
      const names = Array.isArray(input?.names) ? input.names : [];
      for (const name of names) {
        if (typeof name === "string" && markupSkillsByName.has(name)) loaded.add(name);
      }
    }
  }
  return [...loaded];
}

/*
  The one order tool declarations are sent in: the always-on core tools first
  (fixed), loadSkill next, then every skill's tools in MARKUP_SKILLS order.
  The provider serializes declarations in the order given, so a fixed order
  keeps the bytes through the core tools identical whatever skills the router
  picked (or in whatever order), and skills turning on only append.
*/
export const MARKUP_TOOL_ORDER: readonly string[] = [
  ...new Set([
    ...MARKUP_CORE_TOOL_NAMES,
    LOAD_SKILL_TOOL_NAME,
    ...MARKUP_SKILLS.flatMap((skill) => skill.toolNames),
  ]),
];

const markupToolRank = new Map(MARKUP_TOOL_ORDER.map((name, index) => [name, index]));

/*
  Sorts anything keyed or named by tool into MARKUP_TOOL_ORDER. Unknown names
  (none today) go last in their given order. Never adds or drops an entry.
*/
export function sortByMarkupToolOrder<T>(items: readonly T[], getName: (item: T) => string): T[] {
  return items
    .map((item, index) => ({ item, index, rank: markupToolRank.get(getName(item)) ?? Infinity }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map((entry) => entry.item);
}

export function orderMarkupTools<TOOLS extends Record<string, unknown>>(tools: TOOLS): TOOLS {
  return Object.fromEntries(sortByMarkupToolOrder(Object.entries(tools), ([name]) => name)) as TOOLS;
}

export function getMarkupActiveToolNames(loadedSkillNames: Iterable<string>): string[] {
  const names = new Set([...MARKUP_CORE_TOOL_NAMES, LOAD_SKILL_TOOL_NAME]);
  for (const skillName of loadedSkillNames) {
    for (const toolName of markupSkillsByName.get(skillName)?.toolNames ?? []) names.add(toolName);
  }
  return sortByMarkupToolOrder([...names], (name) => name);
}

export function buildMarkupLoadedSkillsContext({
  routedSkillNames,
  toolLoadedSkillNames,
}: {
  routedSkillNames: readonly string[];
  toolLoadedSkillNames: readonly string[];
}): string {
  const allLoaded = [...new Set([...toolLoadedSkillNames, ...routedSkillNames])];
  const routedOnly = routedSkillNames.filter((name) => !toolLoadedSkillNames.includes(name));
  const instructions = routedOnly.map((name) => MARKUP_SKILL_INSTRUCTIONS_BY_NAME.get(name)).join("\n\n");
  return [
    "## Loaded skills",
    allLoaded.length === 0 ? "none" : allLoaded.join(", "),
    ...(instructions.length === 0 ? [] : [instructions]),
  ].join("\n\n");
}

export function createMarkupLoadSkillTool(loadedSkillNames: Set<string>): Tool {
  return tool({
    description: `Load one or more skills by name. Turns on that skill's tools and returns its instructions. Load everything the request needs in ONE call.`,
    inputSchema: z.object({
      names: z.array(z.string()).min(1).describe("Skill names from the Skills list."),
    }),
    execute: async ({ names }) => {
      const unknownNames = names.filter((name) => !markupSkillsByName.has(name));
      const knownNames = names.filter((name) => markupSkillsByName.has(name));
      for (const name of knownNames) loadedSkillNames.add(name);
      return {
        loaded: knownNames,
        ...(unknownNames.length === 0
          ? {}
          : { unknown: unknownNames, available: MARKUP_SKILLS.map((skill) => skill.name) }),
        instructions: knownNames.map((name) => MARKUP_SKILL_INSTRUCTIONS_BY_NAME.get(name)).join("\n\n"),
      };
    },
  });
}
