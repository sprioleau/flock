import { buildToolGuidance, generateDocumentOutline, SYSTEM_STATIC } from "@flock/agent";
import { createActionRegistry, type EmailDocument } from "@flock/email-sdk";
import {
  EDIT_GRAMMAR,
  EDIT_TOOL_NAME,
  PROPERTY_SHEET,
  READ_BLOCK_TOOL_NAME,
  blockToMarkup,
  toMarkup,
} from "@flock/markup";
import { tool, type ModelMessage, type Tool } from "ai";
import { z } from "zod";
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

export const MARKUP_SKILLS: readonly ChatSkill[] = CHAT_SKILLS.flatMap((skill) => {
  const toolNames = skill.toolNames.filter((name) => !TOOLS_REPLACED_BY_EDIT.has(name));
  if (toolNames.length === 0) return [];
  return [{ ...skill, toolNames, description: SKILL_DESCRIPTION_OVERRIDES[skill.name] ?? skill.description }];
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

function buildMarkupStaticCore(): string {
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
    EDIT_GRAMMAR,
    `## Properties by block type\n\n${PROPERTY_SHEET}`,
    keptSections,
  ].join("\n\n");
}

const MARKUP_SKILL_LIST = `## Skills

Your core tools (${EDIT_TOOL_NAME}, ${READ_BLOCK_TOOL_NAME}, undo, redo, askForClarification) make every change to the email you are on. For anything else, call ${LOAD_SKILL_TOOL_NAME} FIRST with every skill the request needs (one call, several names), then use the tools it turns on. Loaded skills are listed in the document context; never load one twice.

${MARKUP_SKILLS.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n")}`;

export const MARKUP_STATIC_INSTRUCTIONS: string = [
  buildMarkupStaticCore(),
  MARKUP_SKILL_LIST,
  USER_FACING_CONDUCT_NOTE,
  DOCUMENT_CONTEXT_NOTE_MARKUP,
  HTML_IMPORT_REFINEMENT_NOTE,
].join("\n\n");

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
}: {
  documentContext: string;
  doc: EmailDocument;
}): string {
  const markup = toMarkup(doc);
  if (markup.length > MAX_INLINE_MARKUP_CHARACTERS) return documentContext;
  const outline = generateDocumentOutline({ doc });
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

/*
  No execute: the browser compiles and applies the script (see the module
  header), then reports the outcome as the tool result.
*/
export function createEditTool(): Tool {
  return tool({
    description: "Change the email you are on with edit lines (set, unset, text, insert, replace, remove, move, theme). All-or-nothing.",
    inputSchema: editToolInputSchema,
  });
}

export function createReadBlockTool(doc: EmailDocument): Tool {
  return tool({
    description: "Markup of one block and everything inside it.",
    inputSchema: z.object({ blockId: z.string().describe("The block's id.") }),
    execute: async ({ blockId }) =>
      doc[blockId] === undefined
        ? { error: `No block has the id ${blockId}.` }
        : { markup: blockToMarkup(doc, blockId) },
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
