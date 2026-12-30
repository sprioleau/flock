import { EDIT_TOOL_NAME } from "@flock/markup";
import type { Operation } from "@flock/email-sdk";
import type { AgentPresenceBlock } from "@/lib/agent-presence-status";
import { summarizeTargetBlock } from "@/lib/agent-presence-status";
import type { FlockChatMessage } from "@/lib/chat-contract";
import { READ_ONLY_TOOL_NAMES } from "../chat/turn-activity";

/*
  What the agent is doing to which block, and the few words its cursor says
  about it. The words name the block the way a person would and only claim
  what the edit itself shows.
*/

export type AgentAction =
  | "reword"
  | "restyle"
  | "swapPicture"
  | "describePicture"
  | "link"
  | "update"
  | "replace"
  | "remove"
  | "move"
  | "add";

export interface AgentStep {
  /*
    Null when the change is not to an existing block (an insert).
  */
  blockId: string | null;
  action: AgentAction;
  /*
    Where an insert goes: the block it lands next to or inside.
  */
  nearBlockId?: string | null;
}

const VERBS: Record<AgentAction, { present: string; past: string }> = {
  reword: { present: "Rewriting", past: "Rewrote" },
  restyle: { present: "Restyling", past: "Restyled" },
  swapPicture: { present: "Changing", past: "Changed" },
  describePicture: { present: "Describing", past: "Described" },
  link: { present: "Linking", past: "Linked" },
  update: { present: "Updating", past: "Updated" },
  replace: { present: "Reworking", past: "Reworked" },
  remove: { present: "Removing", past: "Removed" },
  move: { present: "Moving", past: "Moved" },
  add: { present: "Adding", past: "Added" },
};

const NOUNS_BY_BLOCK_TYPE: Readonly<Record<string, string>> = {
  text: "text",
  button: "button",
  image: "picture",
  link: "link",
  divider: "divider",
  spacer: "spacing",
  section: "section",
  row: "columns",
  column: "column",
};

const ACTIONS_BY_PROPERTY: Readonly<Record<string, AgentAction>> = {
  label: "reword",
  text: "reword",
  src: "swapPicture",
  alt: "describePicture",
  href: "link",
};

function getPropertyAction(property: string | undefined): AgentAction {
  if (property === undefined) {
    return "update";
  }
  return Object.hasOwn(ACTIONS_BY_PROPERTY, property) ? ACTIONS_BY_PROPERTY[property]! : "restyle";
}

/*
  Several properties at once are named by the one a reader notices first.
*/
function getPropertiesAction(properties: unknown): AgentAction {
  const actions = Object.keys(typeof properties === "object" && properties !== null ? properties : {}).map(
    getPropertyAction,
  );
  const noticedFirst = (["reword", "swapPicture"] as const).find((action) => actions.includes(action));
  return noticedFirst ?? actions[0] ?? "update";
}

const ACTIONS_BY_TOOL: Readonly<Record<string, AgentAction>> = {
  updateText: "reword",
  styleTextSpan: "restyle",
  replaceBlockProperties: "replace",
  addBlock: "add",
  addSection: "add",
  scaffoldSection: "add",
  restoreBlocks: "add",
  removeBlock: "remove",
  moveBlock: "move",
  reorderChildren: "move",
  placeBlockBeside: "move",
  unplaceBlockBeside: "move",
};

function getToolAction({ name, properties }: { name: string; properties: unknown }): AgentAction {
  return Object.hasOwn(ACTIONS_BY_TOOL, name) ? ACTIONS_BY_TOOL[name]! : getPropertiesAction(properties);
}

/*
  Tool input arrives a few characters at a time, so an id counts only once
  something follows it ("set btn_pr" could still become btn_prim). A line
  that sets the email-wide theme is about no block.
*/
const EDIT_LINE = /^\s*(set|unset|text|replace|remove|move|insert|theme)\s/;
const EDIT_LINE_TARGET = /^\s*\w+\s+([^\s=]+)\s/;
const INSERT_ANCHOR = /^\s*insert\s+(?:after|before|into)=(\S+)\s/;
const FIRST_PROPERTY = /^\s*\w+\s+\S+\s+(?:[\w-]+\.)?([A-Za-z]\w*)=/;

const ACTIONS_BY_EDIT_VERB: Readonly<Record<string, AgentAction>> = {
  unset: "restyle",
  text: "reword",
  replace: "replace",
  remove: "remove",
  move: "move",
};

function getLineStep(line: string): AgentStep | null {
  const verb = EDIT_LINE.exec(line)?.[1];
  if (verb === undefined || verb === "theme") {
    return null;
  }
  if (verb === "insert") {
    return { blockId: null, action: "add", nearBlockId: INSERT_ANCHOR.exec(line)?.[1] ?? null };
  }
  const blockId = EDIT_LINE_TARGET.exec(line)?.[1];
  if (blockId === undefined) {
    return null;
  }
  return { blockId, action: ACTIONS_BY_EDIT_VERB[verb] ?? getPropertyAction(FIRST_PROPERTY.exec(line)?.[1]) };
}

export function getScriptStep(script: string): AgentStep | null {
  const lines = script.split("\n").filter((line) => EDIT_LINE.test(line));
  const last = lines.at(-1);
  if (last === undefined) {
    return null;
  }
  /*
    While the next block's id is still being typed, the agent is where the
    line before put it.
  */
  const isStillNaming = !last.trimStart().startsWith("theme") && getLineStep(last) === null;
  const line = isStillNaming ? lines.at(-2) : last;
  return line === undefined ? null : getLineStep(line);
}

/*
  The change the agent is writing right now, read from the live turn.
*/
export function getLiveStep(message: FlockChatMessage | undefined): AgentStep | null {
  if (message?.role !== "assistant") {
    return null;
  }
  const part = message.parts.findLast((candidate) => candidate.type.startsWith("tool-")) as
    | { type: string; state?: string; input?: unknown }
    | undefined;
  if (part === undefined || (part.state !== "input-streaming" && part.state !== "input-available")) {
    return null;
  }
  const name = part.type.slice("tool-".length);
  if (READ_ONLY_TOOL_NAMES.has(name)) {
    return null;
  }
  const input = part.input as { script?: unknown; blockId?: unknown; properties?: unknown } | undefined;
  if (name === EDIT_TOOL_NAME) {
    return typeof input?.script === "string" ? getScriptStep(input.script) : null;
  }
  if (typeof input?.blockId === "string") {
    return { blockId: input.blockId, action: getToolAction({ name, properties: input.properties }) };
  }
  return ACTIONS_BY_TOOL[name] === "add" ? { blockId: null, action: "add" } : null;
}

/*
  The block an operation changes or creates. Email-wide changes have none.
*/
export function getOperationStep(operation: Operation): AgentStep & { blockId: string } | null {
  const action = getToolAction({
    name: operation.name,
    properties: "properties" in operation ? operation.properties : undefined,
  });
  if (operation.name === "addSection") {
    return { blockId: operation.section.id, action };
  }
  if (operation.name === "addBlock") {
    return { blockId: operation.block.id, action };
  }
  return "blockId" in operation && typeof operation.blockId === "string"
    ? { blockId: operation.blockId, action }
    : null;
}

function getBlockNoun(block: AgentPresenceBlock | undefined): string | null {
  if (block === undefined) {
    return null;
  }
  if (summarizeTargetBlock(block).kind === "headline") {
    return "headline";
  }
  return NOUNS_BY_BLOCK_TYPE[block.type] ?? null;
}

export function describeAgentStep({
  action,
  block,
  isDone,
  blockCount = 1,
}: {
  action: AgentAction;
  block: AgentPresenceBlock | undefined;
  isDone: boolean;
  blockCount?: number;
}): string {
  if (isDone && blockCount > 1) {
    return `Updated ${blockCount} blocks`;
  }
  /*
    The block being added is not there to be named yet.
  */
  if (action === "add" && !isDone) {
    return "Adding a block";
  }
  const verb = VERBS[action][isDone ? "past" : "present"];
  const noun = getBlockNoun(block);
  if (noun !== null) {
    return `${verb} the ${noun}`;
  }
  return action === "add" || action === "remove" ? `${verb} a block` : `${verb} this block`;
}
