import type { ModelMessage } from "ai";

/*
  Deterministic history compaction for the markup chat variant. No model call,
  no summary: old tool traffic is shrunk by fixed rules so the prompt stops
  growing with every edit script, getBlock output and skill body.

  What is kept and what shrinks:
  - The current turn (the last user message and everything after it) is returned
    untouched, so provider thought signatures on its tool calls stay valid.
  - In older turns, user text and assistant text are verbatim. A tool RESULT is
    replaced by a one-line stub with the tool name, ok or error, the error text
    in full, the ids of blocks it created or touched and every URL. A tool CALL
    input is kept in shape (still an object) with long strings cut to
    MAX_KEPT_STRING_LENGTH characters and a marker. The `loadSkill` call input
    is never touched: `getMarkupSkillsLoadedByToolCalls` derives loaded skills
    from its `names`, so detection still works after compaction.
  - Error results, execution denials, approval parts and every providerOptions
    field are left exactly as they were.
  - Messages are never removed here. The one exception is the turn cap: when the
    history holds more than MAX_HISTORY_USER_TURNS user turns, the oldest whole
    turns are dropped. A turn starts at a user message and carries its own tool
    calls and results, so a call is never separated from its result.

  The function is pure and idempotent: stubs and markers are recognised and
  skipped, so compacting compacted messages returns identical content and the
  prompt prefix stays byte-stable across requests.
*/

export const MAX_HISTORY_USER_TURNS = 12;
export const MAX_KEPT_STRING_LENGTH = 200;
const SMALL_RESULT_LENGTH = 240;
const MAX_STUB_IDS = 30;
const MAX_STUB_URLS = 10;
const MAX_STUB_SCALAR_LENGTH = 80;
export const STUB_PREFIX = "[history stub] ";
const OMITTED_MARKER_PATTERN = /\[…\d+ chars omitted\]/;

type ContentPart = Exclude<ModelMessage["content"], string>[number];
type OutputLike = { type: string; value?: unknown };

function omittedMarker(count: number): string {
  return `[…${count} chars omitted]`;
}

function truncateString(text: string): string {
  if (text.length <= MAX_KEPT_STRING_LENGTH || OMITTED_MARKER_PATTERN.test(text)) return text;
  return `${text.slice(0, MAX_KEPT_STRING_LENGTH)} ${omittedMarker(text.length - MAX_KEPT_STRING_LENGTH)}`;
}

/*
  An edit script is one verb per line. Keep each line's verb and target (its
  start) and cut only the long inserted markup.
*/
function compactEditScript(script: string): string {
  return script
    .split("\n")
    .map((line) => truncateString(line))
    .join("\n");
}

function compactValue(value: unknown): unknown {
  if (typeof value === "string") return truncateString(value);
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const compacted = compactValue(item);
      if (compacted !== item) changed = true;
      return compacted;
    });
    return changed ? next : value;
  }
  if (typeof value === "object" && value !== null) {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      const compacted = compactValue(item);
      if (compacted !== item) changed = true;
      next[key] = compacted;
    }
    return changed ? next : value;
  }
  return value;
}

function compactToolCallInput(toolName: string, input: unknown): unknown {
  if (toolName === "loadSkill") return input;
  if (toolName === "edit" && typeof input === "object" && input !== null) {
    const script = (input as { script?: unknown }).script;
    if (typeof script !== "string") return input;
    const compacted = compactEditScript(script);
    return compacted === script ? input : { ...input, script: compacted };
  }
  return compactValue(input);
}

/*
  ---------------------------------------------------------------------------
  Result stubs
  ---------------------------------------------------------------------------
*/

const ID_KEY_PATTERN = /^(id|ids)$|(Id|Ids|_id)$/;
const URL_PATTERN = /https?:\/\/[^\s"'<>)\\]+/g;
const MARKUP_ID_PATTERN = /\bid=([A-Za-z0-9_-]+)/g;

interface Collector {
  ids: Set<string>;
  urls: Set<string>;
  names: Set<string>;
}

function collectReferences({ value, collector, key }: { value: unknown; collector: Collector; key?: string }): void {
  const { ids, urls, names } = collector;
  if (typeof value === "string") {
    if (key !== undefined && ID_KEY_PATTERN.test(key)) ids.add(value);
    if (key === "name" && value.length <= MAX_STUB_SCALAR_LENGTH) names.add(value);
    for (const match of value.matchAll(MARKUP_ID_PATTERN)) ids.add(match[1]);
    for (const match of value.matchAll(URL_PATTERN)) urls.add(match[0]);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectReferences({ value: item, collector, key });
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const [childKey, item] of Object.entries(value)) collectReferences({ value: item, collector, key: childKey });
  }
}

function formatCapped({ label, items, cap }: { label: string; items: Set<string>; cap: number }): string | null {
  if (items.size === 0) return null;
  const all = [...items];
  const shown = all.slice(0, cap).join(", ");
  return `${label}: ${shown}${all.length > cap ? ` (+${all.length - cap} more)` : ""}`;
}

function describeScalars(value: unknown): string[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [];
  const parts: string[] = [];
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "boolean" || typeof item === "number") parts.push(`${key}=${item}`);
    else if (typeof item === "string" && item.length <= MAX_STUB_SCALAR_LENGTH && !ID_KEY_PATTERN.test(key)) {
      parts.push(`${key}=${item}`);
    }
  }
  return parts;
}

function outputPayload(output: OutputLike): unknown {
  return output.value;
}

function isStubbedOutput(output: OutputLike): boolean {
  return output.type === "text" && typeof output.value === "string" && output.value.startsWith(STUB_PREFIX);
}

function isErrorOutput(output: OutputLike): boolean {
  return output.type === "error-text" || output.type === "error-json" || output.type === "execution-denied";
}

function readReturnedError(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
  const error = (payload as { error?: unknown }).error;
  return typeof error === "string" ? error : null;
}

function loadSkillNames(payload: unknown, callInput: unknown): string[] {
  const fromInput = (callInput as { names?: unknown } | undefined)?.names;
  if (Array.isArray(fromInput)) return fromInput.filter((name): name is string => typeof name === "string");
  const fromResult = (payload as { loaded?: unknown } | undefined)?.loaded;
  return Array.isArray(fromResult) ? fromResult.filter((name): name is string => typeof name === "string") : [];
}

function buildResultStub({
  toolName,
  output,
  callInput,
}: {
  toolName: string;
  output: OutputLike;
  callInput: unknown;
}): OutputLike | null {
  if (isErrorOutput(output) || isStubbedOutput(output)) return null;
  const payload = outputPayload(output);
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload ?? null);
  const returnedError = readReturnedError(payload);

  if (toolName === "loadSkill" && returnedError === null) {
    const names = loadSkillNames(payload, callInput);
    const label = names.length === 0 ? "skills" : names.length === 1 ? `skill ${names[0]}` : `skills ${names.join(", ")}`;
    const text = `${STUB_PREFIX}${label} ${names.length > 1 ? "were" : "was"} loaded earlier; call loadSkill again if needed`;
    return { type: "text", value: text };
  }

  if (serialized.length <= SMALL_RESULT_LENGTH) return null;

  const ids = new Set<string>();
  const urls = new Set<string>();
  const names = new Set<string>();
  collectReferences({ value: payload, collector: { ids, urls, names } });
  const segments = [
    `${toolName} ${returnedError === null ? "ok" : "error"}`,
    returnedError === null ? null : `error: ${returnedError}`,
    ...describeScalars(payload),
    formatCapped({ label: "names", items: names, cap: MAX_STUB_IDS }),
    formatCapped({ label: "ids", items: ids, cap: MAX_STUB_IDS }),
    formatCapped({ label: "urls", items: urls, cap: MAX_STUB_URLS }),
  ].filter((segment): segment is string => segment !== null);
  return { type: "text", value: `${STUB_PREFIX}${segments.join("; ")}` };
}

/*
  ---------------------------------------------------------------------------
  Messages
  ---------------------------------------------------------------------------
*/

function compactAssistantMessage(message: ModelMessage): ModelMessage {
  if (message.role !== "assistant" || typeof message.content === "string") return message;
  let changed = false;
  const content = message.content.map((part): ContentPart => {
    if (part.type !== "tool-call") return part;
    const nextInput = compactToolCallInput(part.toolName, part.input);
    if (nextInput === part.input) return part;
    changed = true;
    return { ...part, input: nextInput };
  });
  return changed ? ({ ...message, content } as ModelMessage) : message;
}

function compactToolMessage(message: ModelMessage, callInputs: Map<string, unknown>): ModelMessage {
  if (message.role !== "tool") return message;
  let changed = false;
  const content = message.content.map((part) => {
    if (part.type !== "tool-result") return part;
    const stub = buildResultStub({
      toolName: part.toolName,
      output: part.output as OutputLike,
      callInput: callInputs.get(part.toolCallId),
    });
    if (stub === null) return part;
    changed = true;
    return { ...part, output: stub as typeof part.output };
  });
  return changed ? ({ ...message, content } as ModelMessage) : message;
}

function dropOldestTurns(messages: ModelMessage[]): ModelMessage[] {
  const userIndexes: number[] = [];
  messages.forEach((message, index) => {
    if (message.role === "user") userIndexes.push(index);
  });
  if (userIndexes.length <= MAX_HISTORY_USER_TURNS) return messages;
  return messages.slice(userIndexes[userIndexes.length - MAX_HISTORY_USER_TURNS]);
}

export function compactHistory(messages: readonly ModelMessage[]): ModelMessage[] {
  const bounded = dropOldestTurns([...messages]);
  const currentTurnStart = bounded.findLastIndex((message) => message.role === "user");
  if (currentTurnStart <= 0) return bounded;

  // Original (pre-compaction) inputs, so a result stub can name its call's skills.
  const callInputs = new Map<string, unknown>();
  for (const message of bounded.slice(0, currentTurnStart)) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type === "tool-call") callInputs.set(part.toolCallId, part.input);
    }
  }

  return bounded.map((message, index) => {
    if (index >= currentTurnStart) return message;
    if (message.role === "assistant") return compactAssistantMessage(message);
    if (message.role === "tool") return compactToolMessage(message, callInputs);
    return message;
  });
}
