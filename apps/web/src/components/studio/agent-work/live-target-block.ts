import { EDIT_TOOL_NAME } from "@flock/markup";
import type { FlockChatMessage } from "@/lib/chat-contract";
import { getTargetBlockId, READ_ONLY_TOOL_NAMES } from "../chat/turn-activity";

/*
  Which block the agent is writing a change to, read from the live turn.

  Tool input arrives a few characters at a time, so an id counts only once
  something follows it ("set btn_pr" could still become btn_prim). A line
  that inserts, or that sets the email-wide theme, is not about an existing
  block and names none.
*/
const EDIT_LINE_TARGET = /^\s*(?:set|unset|text|replace|remove|move)\s+([^\s=]+)\s/;

export function getScriptTargetId(script: string): string | null {
  const lastLine = script.split("\n").findLast((line) => /^\s*(?:set|unset|text|replace|remove|move|insert|theme)\s/.test(line));
  return lastLine === undefined ? null : (EDIT_LINE_TARGET.exec(lastLine)?.[1] ?? null);
}

export function getLiveTargetBlockId(message: FlockChatMessage | undefined): string | null {
  if (message?.role !== "assistant") {
    return null;
  }
  const part = message.parts.findLast((candidate) => candidate.type.startsWith("tool-")) as
    | { type: string; state?: string; input?: unknown }
    | undefined;
  if (part === undefined || (part.state !== "input-streaming" && part.state !== "input-available")) {
    return null;
  }
  const toolName = part.type.slice("tool-".length);
  if (READ_ONLY_TOOL_NAMES.has(toolName)) {
    return null;
  }
  if (toolName === EDIT_TOOL_NAME) {
    const script = (part.input as { script?: unknown } | undefined)?.script;
    return typeof script === "string" ? getScriptTargetId(script) : null;
  }
  return getTargetBlockId(part.input) ?? null;
}
