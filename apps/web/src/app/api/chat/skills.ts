import { buildToolGuidance } from "@flock/agent";
import { createActionRegistry } from "@flock/email-sdk";
import { tool, type ModelMessage, type Tool } from "ai";
import { z } from "zod";
import { chatActionRegistry } from "./registry";

/*
  The "skills" pipeline variant's packaging of the toolset (progressive
  disclosure). A small core of tools is always on; every other tool belongs
  to exactly one skill, and a skill's tools turn on only once it is loaded.

  A skill loads two ways:
  - the rules pre-router, which reads the user's latest message for cues
    ("columns", "brand", a URL…) and loads matching skills before the first
    model call, so the common case costs no extra step;
  - the loadSkill tool, for whatever the router missed.

  Loaded skills are STICKY for the thread. That state is derived from the
  conversation itself (every earlier loadSkill call is in the history), so
  the auto-continue requests of one turn and later turns all agree without a
  server-side store.

  Measured on the agent benchmark (branch bench/agent-variants, 2026-12-08):
  about half the input tokens of single-pass at similar latency, and a higher
  pass rate.
*/

export const LOAD_SKILL_TOOL_NAME = "loadSkill";

export const CORE_TOOL_NAMES: readonly string[] = [
  "getBlockDetails",
  "updateText",
  "updateBlockProperties",
  "addBlock",
  "removeBlock",
  "moveBlock",
  "undo",
  "redo",
  "askForClarification",
];

export interface ChatSkill {
  name: string;
  description: string;
  toolNames: readonly string[];
  /*
    Words in the user's message that make this skill near-certain to be
    needed. False positives only cost tokens; misses cost one loadSkill step.
  */
  cue: RegExp;
}

export const CHAT_SKILLS: readonly ChatSkill[] = [
  {
    name: "web-reading",
    description: "Read a web page the user linked and build or update email content from it.",
    toolNames: ["readWebPage"],
    cue: /https?:\/\/|\bwww\.|\b[a-z0-9-]+\.(com|org|net|io|co|dev|app)\b/i,
  },
  {
    name: "brand-and-style",
    description:
      "Themes, email-wide colors and fonts, document settings and inline text styling (bold, italic, links, color on part of a text).",
    toolNames: ["applyTheme", "applyThemeToDraft", "updateDocumentSettings", "styleTextSpan"],
    cue: /\b(brand|theme|colou?rs?|fonts?|palette|background|bold|italic|underline|link|width)\b/i,
  },
  {
    name: "layout",
    description:
      "Redesign or rebuild the whole email in one step, add or build whole sections from the section catalog, add shaped section dividers (slants, curves, waves, zigzags), propose section variations, reorder children, place blocks side by side or unstack them, replace or restore blocks.",
    toolNames: [
      "rebuildEmail",
      "addSection",
      "scaffoldSection",
      "addSectionDivider",
      "proposeSectionVariations",
      "reorderChildren",
      "placeBlockBeside",
      "unplaceBlockBeside",
      "replaceBlockProperties",
      "restoreBlocks",
    ],
    cue: /\b(re-?design\w*|rebuild\w*|revamp\w*|overhaul\w*|start over|from scratch|whole email|entire (email|draft)|sections?|dividers?|slant(ed|s)?|wav(y|es?)|zigzags?|layout|columns?|side by side|beside|next to|reorder|stack|unstack|testimonials?|hero|footer|header|variations?|restore)\b/i,
  },
  {
    name: "images",
    description: "Find images in the user's library or generate a new image for an image block.",
    toolNames: ["listAssets", "generateImage"],
    /*
      "generate"/"create" alone would also catch section and draft requests,
      so they only count next to a visual noun; the plain nouns cover the rest.
    */
    cue: /\b(images?|photos?|photography|pictures?|logo|assets?|illustrat\w*|graphics?|visuals?|banners?|artwork|render(ing)?s?)\b/i,
  },
  {
    name: "review-and-send",
    description:
      "Inspect the rendered email for problems, propose edits as suggestion cards, switch the preview, send a test email.",
    toolNames: ["inspectRenderedEmail", "proposeEdits", "showPreview", "sendTestEmail"],
    cue: /\b(check|review|preview|mobile|desktop|dark mode|send|test email|problems?|issues?|suggest(ions?)?|improve)\b/i,
  },
  {
    name: "drafts-and-versions",
    description: "Create new drafts or go back to an earlier version.",
    toolNames: ["createDraft", "goToVersion"],
    cue: /\b(drafts?|versions?|go back|revert)\b/i,
  },
  {
    name: "workspace",
    description: "Open editor panels and create a new agent persona.",
    toolNames: ["openPanel", "createPersona"],
    cue: /\b(agents?|personas?|panel|open the)\b/i,
  },
];

const skillsByName = new Map(CHAT_SKILLS.map((skill) => [skill.name, skill]));

function buildRegistrySlice(toolNames: readonly string[]) {
  return createActionRegistry(
    toolNames.flatMap((name) => {
      const action = chatActionRegistry.actionsByName.get(name);
      return action === undefined ? [] : [action];
    }),
  );
}

/*
  Built ONCE at module load, like the single-pass prompt: the static prefix
  must be byte-identical across requests for Gemini implicit caching.
*/
const FULL_TOOL_GUIDANCE = buildToolGuidance(chatActionRegistry);
const CORE_TOOL_GUIDANCE = buildToolGuidance(buildRegistrySlice(CORE_TOOL_NAMES));

const SKILL_INSTRUCTIONS_BY_NAME = new Map(
  CHAT_SKILLS.map((skill) => [
    skill.name,
    buildToolGuidance(buildRegistrySlice(skill.toolNames)).replace(
      "## Available tools",
      `## Skill: ${skill.name} (loaded; these tools are now available)`,
    ),
  ]),
);

const SKILL_LIST = `## Skills

Your core tools cover small edits to existing blocks. For anything else, call ${LOAD_SKILL_TOOL_NAME} FIRST with every skill the request needs (one call, several names), then use the tools it turns on. Skills that are already loaded are listed in the document context; never load one twice.

${CHAT_SKILLS.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n")}`;

/*
  The single-pass static prompt with the per-tool guidance swapped for the
  core guidance plus the skill list. Throws at module load rather than
  silently shipping the full guidance if the prompt's assembly ever changes.
*/
export function buildSkillsStaticInstructions(singlePassStaticInstructions: string): string {
  if (!singlePassStaticInstructions.includes(FULL_TOOL_GUIDANCE)) {
    throw new Error("Skills prompt: the single-pass tool guidance was not found to replace.");
  }
  return singlePassStaticInstructions.replace(
    FULL_TOOL_GUIDANCE,
    `${CORE_TOOL_GUIDANCE}\n\n${SKILL_LIST}`,
  );
}

function getMessageText(message: ModelMessage): string {
  if (typeof message.content === "string") return message.content;
  return message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join(" ");
}

/*
  Skills the pre-router would load for the latest user message.
*/
export function routeSkills(messages: readonly ModelMessage[]): string[] {
  const latestUserMessage = messages.findLast((message) => message.role === "user");
  if (latestUserMessage === undefined) return [];
  const text = getMessageText(latestUserMessage);
  return CHAT_SKILLS.filter((skill) => skill.cue.test(text)).map((skill) => skill.name);
}

/*
  Skills a loadSkill call earlier in this conversation already loaded. Their
  instructions are in that call's result, which is still in the history.
*/
export function getSkillsLoadedByToolCalls(messages: readonly ModelMessage[]): string[] {
  const loaded = new Set<string>();
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type !== "tool-call" || part.toolName !== LOAD_SKILL_TOOL_NAME) continue;
      const input = part.input as { names?: unknown } | undefined;
      const names = Array.isArray(input?.names) ? input.names : [];
      for (const name of names) {
        if (typeof name === "string" && skillsByName.has(name)) loaded.add(name);
      }
    }
  }
  return [...loaded];
}

export function getActiveToolNames(loadedSkillNames: Iterable<string>): string[] {
  const names = new Set([...CORE_TOOL_NAMES, LOAD_SKILL_TOOL_NAME]);
  for (const skillName of loadedSkillNames) {
    for (const toolName of skillsByName.get(skillName)?.toolNames ?? []) names.add(toolName);
  }
  return [...names];
}

/*
  The fresh-context section that tells the model what is loaded. Skills the
  router loaded have no loadSkill result in the history, so their
  instructions ride here instead.
*/
export function buildLoadedSkillsContext({
  routedSkillNames,
  toolLoadedSkillNames,
}: {
  routedSkillNames: readonly string[];
  toolLoadedSkillNames: readonly string[];
}): string {
  const allLoaded = [...new Set([...toolLoadedSkillNames, ...routedSkillNames])];
  const routedOnly = routedSkillNames.filter((name) => !toolLoadedSkillNames.includes(name));
  const instructions = routedOnly.map((name) => SKILL_INSTRUCTIONS_BY_NAME.get(name)).join("\n\n");
  return [
    "## Loaded skills",
    allLoaded.length === 0 ? "none" : allLoaded.join(", "),
    ...(instructions.length === 0 ? [] : [instructions]),
  ].join("\n\n");
}

/*
  loadSkill turns on a skill's tools (through the pipeline's prepareStep,
  which reads `loadedSkillNames` before every step) and returns its
  instructions.
*/
export function createLoadSkillTool(loadedSkillNames: Set<string>): Tool {
  return tool({
    description: `Load one or more skills by name. Turns on that skill's tools and returns its instructions. Load everything the request needs in ONE call.`,
    inputSchema: z.object({
      names: z.array(z.string()).min(1).describe("Skill names from the Skills list."),
    }),
    execute: async ({ names }) => {
      const unknownNames = names.filter((name) => !skillsByName.has(name));
      const knownNames = names.filter((name) => skillsByName.has(name));
      for (const name of knownNames) loadedSkillNames.add(name);
      return {
        loaded: knownNames,
        ...(unknownNames.length === 0
          ? {}
          : { unknown: unknownNames, available: CHAT_SKILLS.map((skill) => skill.name) }),
        instructions: knownNames.map((name) => SKILL_INSTRUCTIONS_BY_NAME.get(name)).join("\n\n"),
      };
    },
  });
}
