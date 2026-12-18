import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createGoogleGenerativeAI, google } from "@ai-sdk/google";
import { dispatchContentAction, getAction, SECTION_TEMPLATE_IDS, type EmailDocument } from "@flock/email-sdk";
import {
  compileEditScript,
  EDIT_TOOL_NAME,
  formatEditScriptError,
  READ_BLOCK_TOOL_NAME,
  type MarkupLevel,
} from "@flock/markup";
import {
  APICallError,
  generateText,
  stepCountIs,
  tool,
  wrapLanguageModel,
  type LanguageModel,
  type LanguageModelMiddleware,
  type ModelMessage,
  type ToolCallPart,
  type ToolResultPart,
  type ToolSet,
} from "ai";
import { test, vi } from "vitest";
import { assembleMarkupPrompt } from "@/app/api/chat/assemble-prompt";
import { compactHistory } from "@/app/api/chat/compact-history";
import { DEFAULT_GEMINI_MODEL_ID, MAX_STEP_COUNT } from "@/app/api/chat/constants";
import {
  AS_WRITTEN_KEY,
  createEditTool,
  createLevel2EditTool,
  createMarkupLoadSkillTool,
  createReadBlockTool,
  getMarkupActiveToolNames,
  getMarkupSkillsLoadedByToolCalls,
  orderMarkupTools,
  routeMarkupSkills,
  TOOLS_REPLACED_BY_EDIT,
  withLevel2BlockIdInputs,
} from "@/app/api/chat/markup-variant";
import { toModelInputSchema } from "@/app/api/chat/model-schema";
import { buildRepairToolSet, createToolCallRepairer } from "@/app/api/chat/pipeline";
import { chatActionRegistry } from "@/app/api/chat/registry";
import { LOAD_SKILL_TOOL_NAME } from "@/app/api/chat/skills";
import { getSkillsUsedSinceLastUserMessage } from "@/lib/clef/chat-skill-route";
import { toAISDKToolDefinitions } from "@flock/email-sdk";
import { MARKUP_MODEL_BUDGETS_PATH, RESULTS_DIRECTORY } from "./bench-files";
import {
  checkMarkupModelBudgets,
  countToolSetChanges,
  summarizeCaching,
  tightenMarkupModelBudgets,
  type CallUsage,
  type MarkupModelBudgets,
  type MarkupModelMeasures,
  type RequestToolSet,
} from "./markup-model-metrics";
import { buildModelConversations, type ModelConversation, type ModelTurn } from "./markup-model-turns";

/*
  The body of `pnpm --filter web bench:markup-model` (scripts/bench-markup-model.mjs
  runs this file under vitest for the app's aliases). Not a *.test.ts file,
  so the normal suite never loads it, and it is the only bench that calls a
  real model: it needs GOOGLE_GENERATIVE_AI_API_KEY and spends free-tier quota.

  What it measures: the same scripted editing conversations against the real
  Gemini model the chat pipeline uses, once at markup level 1 and once at
  level 2 (FLOCK_MARKUP_LEVEL=2). Each request is assembled by
  assembleMarkupPrompt with the tools pipeline.ts builds (registry tools
  without execute, the level's edit and getBlock tools, loadSkill), the same
  step cap, active-tool gating and repair hook (createToolCallRepairer). The
  browser half is simulated the way use-flock-chat.ts does it: each edit
  script is compiled with the real compiler against the current document and
  applied all or nothing, content tools go through dispatchContentAction,
  failures go back to the model as tool errors and the turn auto-continues
  (up to 4 continuations) unless the last step was successful edits that
  already carried the reply. History keeps the model's own messages (thought
  signatures included) and, at level 2, the edit calls as the level 2 tool
  stored them, which assembleMarkupPrompt replays as written.

  Differences from production, on purpose: generateText instead of
  streamText (same model calls, no UI stream), the Clef router is skipped
  (regex routing only, as in the token bench), and host-side tools
  (readWebPage, listAssets, widgets) are not run: a call to one gets a
  "not available in this bench" result. The turns are chosen so none needs
  them.

  Quota: calls are spaced (BENCH_MIN_INTERVAL_MS, default 6000), a 429 backs
  off and retries, a daily quota error stops the run, and BENCH_MAX_CALLS
  (default 150) caps every HTTP call including repairs and retries. Turns
  left when a limit hits are reported as not run, never as failures.
*/

vi.mock("@/lib/content-ingestion/ingest-page", () => ({ readWebPage: async () => ({}), ingestPage: async () => ({}) }));

const MAX_CALLS = Number(process.env.BENCH_MAX_CALLS ?? 150);
const MIN_INTERVAL_MS = Number(process.env.BENCH_MIN_INTERVAL_MS ?? 6_000);
const MAX_RATE_LIMIT_RETRIES = 4;
const TURN_LIMIT = process.env.BENCH_TURN_LIMIT === undefined ? Infinity : Number(process.env.BENCH_TURN_LIMIT);
/*
  BENCH_CONVERSATIONS: comma-separated substrings; only conversations whose
  name contains one of them run (all when unset).
*/
const CONVERSATION_FILTERS = (process.env.BENCH_CONVERSATIONS ?? "").split(",").map((item) => item.trim()).filter(Boolean);
/*
  BENCH_CAPTURE_FILE: opt-in request capture for token analysis. Every
  generateContent call appends one JSON line to this file: the turn and
  level it belongs to, the exact request body sent to the provider and the
  provider's usageMetadata (promptTokenCount, cachedContentTokenCount). The
  key travels in a header, never in the body, so the file holds no secret.
*/
const CAPTURE_FILE = process.env.BENCH_CAPTURE_FILE ?? "";
const LEVELS: readonly MarkupLevel[] = process.env.BENCH_LEVELS === "1" ? [1] : process.env.BENCH_LEVELS === "2" ? [2] : [1, 2];
/*
  use-flock-chat.ts MAX_AUTO_CONTINUATIONS_PER_TURN (a React module, so the
  value is restated here rather than imported).
*/
const MAX_AUTO_CONTINUATIONS_PER_TURN = 4;
const MODEL_ID = process.env.GEMINI_MODEL_ID ?? DEFAULT_GEMINI_MODEL_ID;
const JSON_PATH = `${RESULTS_DIRECTORY}markup-model.json`;
/*
  The level 1 ratchet: cached share, model calls per edit and edit success.
  Checked only on a full run (every conversation, every turn run), within
  MARKUP_MODEL_NOISE_MARGINS. BENCH_UPDATE_BUDGETS=1 locks in improvements.
*/
const MODEL_BUDGETS_PATH = MARKUP_MODEL_BUDGETS_PATH;
const IS_UPDATING_BUDGETS = process.env.BENCH_UPDATE_BUDGETS === "1";
const MARKDOWN_PATH = `${RESULTS_DIRECTORY}markup-model.md`;
const THOUGHT_SIGNATURE_PATTERN = /thought.?signature/i;
const FIXTURE_TOOL_NAMES: ReadonlySet<string> = new Set(["readWebPage", "createDraft"]);
const KNOWN_TEMPLATE_IDS: ReadonlySet<string> = new Set(SECTION_TEMPLATE_IDS);

/*
  ---------------------------------------------------------------------------
  Metering middleware: throttle, back off, count, collect
  ---------------------------------------------------------------------------
*/

class QuotaExhaustedError extends Error {}

const captureLabel = { conversation: "", turnId: "", level: 1 as MarkupLevel, request: 0 };

function readRequestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

function createCapturingFetch(path: string): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    if (!/:generateContent\b/.test(readRequestUrl(input)) || typeof init?.body !== "string") return response;
    const payload = (await response.clone().json().catch(() => null)) as { usageMetadata?: unknown } | null;
    appendFileSync(
      path,
      `${JSON.stringify({ ...captureLabel, status: response.status, body: JSON.parse(init.body), usageMetadata: payload?.usageMetadata ?? null })}\n`,
    );
    return response;
  };
}

interface TurnMeter {
  callCount: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedInputTokens: number;
  thoughtSignatureErrors: string[];
  /*
    Provider warnings that a replayed function call had no thought signature
    (the provider then injects the documented skip sentinel). Split by
    whether the call was the model's own or a scripted fixture call.
  */
  missingSignatureWarningsOnModelCalls: number;
  missingSignatureWarningsOnFixtureCalls: number;
  unknownTemplateIds: string[];
  templateIdsNamed: string[];
  apiErrors: string[];
  /*
    Every successful call's input and cached tokens, repairs included.
  */
  callUsages: CallUsage[];
}

function createTurnMeter(): TurnMeter {
  return {
    callCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cachedInputTokens: 0,
    thoughtSignatureErrors: [],
    missingSignatureWarningsOnModelCalls: 0,
    missingSignatureWarningsOnFixtureCalls: 0,
    unknownTemplateIds: [],
    templateIdsNamed: [],
    apiErrors: [],
    callUsages: [],
  };
}

const runState = {
  totalCalls: 0,
  lastCallAt: 0,
  isQuotaExhausted: false,
  quotaMessage: null as string | null,
  meter: createTurnMeter(),
  /*
    The tools declared on every main-loop step (repair re-asks declare only
    the failed tool and are left out), in call order.
  */
  stepToolSets: [] as Array<RequestToolSet & { level: MarkupLevel }>,
};

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function readNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "object" && value !== null && "total" in value) return readNumber((value as { total: unknown }).total);
  return 0;
}

function readNested(value: unknown, key: string): number {
  if (typeof value !== "object" || value === null) return 0;
  return readNumber((value as Record<string, unknown>)[key]);
}

function collectTemplateIds(value: unknown, found: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectTemplateIds(item, found);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const [key, item] of Object.entries(value)) {
    if (key === "templateId" && typeof item === "string") found.push(item);
    else collectTemplateIds(item, found);
  }
}

function parseToolInput(input: unknown): unknown {
  if (typeof input !== "string") return input;
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

function readErrorText(error: unknown): string {
  if (APICallError.isInstance(error)) return `${error.statusCode ?? "?"} ${error.message} ${error.responseBody ?? ""}`;
  return error instanceof Error ? error.message : String(error);
}

function readRetryDelayMs(text: string): number {
  const seconds = text.match(/retry(?:Delay)?[^0-9]{0,12}(\d+(?:\.\d+)?)\s*s/i)?.[1];
  return seconds === undefined ? 30_000 : Math.min(Math.ceil(Number(seconds) * 1000) + 1_000, 90_000);
}

function recordWarnings(warnings: unknown): void {
  if (!Array.isArray(warnings)) return;
  for (const warning of warnings) {
    const message = typeof warning === "object" && warning !== null ? String((warning as { message?: unknown }).message ?? "") : "";
    if (!/without a `thoughtSignature`/.test(message)) continue;
    const toolNames = [...message.matchAll(/`([A-Za-z]+)`/g)].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));
    const namedTools = toolNames.filter((name) => name !== "functionCall" && name !== "thoughtSignature");
    if (namedTools.some((name) => !FIXTURE_TOOL_NAMES.has(name))) runState.meter.missingSignatureWarningsOnModelCalls += 1;
    else runState.meter.missingSignatureWarningsOnFixtureCalls += 1;
  }
}

const meteringMiddleware: LanguageModelMiddleware = {
  specificationVersion: "v4",
  wrapGenerate: async ({ doGenerate }) => {
    for (let attempt = 0; ; attempt += 1) {
      if (runState.isQuotaExhausted) throw new QuotaExhaustedError(runState.quotaMessage ?? "quota exhausted");
      if (runState.totalCalls >= MAX_CALLS) {
        runState.isQuotaExhausted = true;
        runState.quotaMessage = `call cap of ${MAX_CALLS} reached`;
        throw new QuotaExhaustedError(runState.quotaMessage);
      }
      const wait = runState.lastCallAt + MIN_INTERVAL_MS - Date.now();
      if (wait > 0) await sleep(wait);
      runState.lastCallAt = Date.now();
      runState.totalCalls += 1;
      runState.meter.callCount += 1;
      try {
        const result = await doGenerate();
        runState.meter.inputTokens += readNumber(result.usage.inputTokens);
        runState.meter.outputTokens += readNumber(result.usage.outputTokens);
        runState.meter.reasoningTokens += readNested(result.usage.outputTokens, "reasoning");
        runState.meter.cachedInputTokens += readNested(result.usage.inputTokens, "cacheRead");
        runState.meter.callUsages.push({
          inputTokens: readNumber(result.usage.inputTokens),
          cachedTokens: readNested(result.usage.inputTokens, "cacheRead"),
        });
        recordWarnings(result.warnings);
        for (const part of result.content) {
          if (part.type !== "tool-call") continue;
          const templateIds: string[] = [];
          collectTemplateIds(parseToolInput(part.input), templateIds);
          runState.meter.templateIdsNamed.push(...templateIds);
          runState.meter.unknownTemplateIds.push(...templateIds.filter((id) => !KNOWN_TEMPLATE_IDS.has(id)));
        }
        return result;
      } catch (error) {
        const text = readErrorText(error);
        if (THOUGHT_SIGNATURE_PATTERN.test(text)) runState.meter.thoughtSignatureErrors.push(text.slice(0, 300));
        const isRateLimited = APICallError.isInstance(error) && error.statusCode === 429;
        if (isRateLimited && /per.?day|PerDay|daily/i.test(text)) {
          runState.isQuotaExhausted = true;
          runState.quotaMessage = `daily quota: ${text.slice(0, 200)}`;
          throw new QuotaExhaustedError(runState.quotaMessage);
        }
        if (isRateLimited && attempt < MAX_RATE_LIMIT_RETRIES) {
          const delay = readRetryDelayMs(text) * (attempt + 1);
          process.stdout.write(`  429, waiting ${Math.round(delay / 1000)}s\n`);
          await sleep(delay);
          continue;
        }
        if (isRateLimited) {
          runState.isQuotaExhausted = true;
          runState.quotaMessage = `rate limited after ${MAX_RATE_LIMIT_RETRIES} retries: ${text.slice(0, 200)}`;
        }
        runState.meter.apiErrors.push(text.slice(0, 300));
        throw error;
      }
    }
  },
};

/*
  ---------------------------------------------------------------------------
  Tools, as pipeline.ts builds them for the markup variant
  ---------------------------------------------------------------------------
*/

function buildRegistrySchemaOnlyTools(): ToolSet {
  return Object.fromEntries(
    toAISDKToolDefinitions(chatActionRegistry).map((definition) => [
      definition.name,
      tool({ description: definition.description, inputSchema: toModelInputSchema(definition.inputSchema, { toolName: definition.name }) }),
    ]),
  );
}

const registrySchemaOnlyTools = buildRegistrySchemaOnlyTools();

function buildMarkupTools({ doc, level, loadedSkillNames }: { doc: EmailDocument; level: MarkupLevel; loadedSkillNames: Set<string> }): ToolSet {
  const registryTools = Object.fromEntries(Object.entries(registrySchemaOnlyTools).filter(([name]) => !TOOLS_REPLACED_BY_EDIT.has(name)));
  return orderMarkupTools({
    ...(level === 2 ? withLevel2BlockIdInputs({ tools: registryTools, doc }) : registryTools),
    [EDIT_TOOL_NAME]: level === 2 ? createLevel2EditTool(doc) : createEditTool(),
    [READ_BLOCK_TOOL_NAME]: createReadBlockTool(doc, level),
    [LOAD_SKILL_TOOL_NAME]: createMarkupLoadSkillTool(loadedSkillNames),
  });
}

/*
  ---------------------------------------------------------------------------
  The browser half: apply what the model asked for
  ---------------------------------------------------------------------------
*/

interface AppliedCall {
  toolName: string;
  isApplied: boolean;
  message: string | null;
  scriptAsWritten: string | null;
  hasAsWritten: boolean;
}

function serializeFailure(message: string): string {
  return JSON.stringify({ status: "failed", failureKind: "retryable", errors: [{ code: "op_validation_failed", message }] });
}

function applyToolCall({ part, doc }: { part: ToolCallPart; doc: EmailDocument }): {
  doc: EmailDocument;
  result: ToolResultPart;
  applied: AppliedCall;
} {
  const base = { type: "tool-result" as const, toolCallId: part.toolCallId, toolName: part.toolName };
  const input = (typeof part.input === "object" && part.input !== null ? part.input : {}) as Record<string, unknown>;
  if (part.toolName === EDIT_TOOL_NAME) {
    const script = typeof input.script === "string" ? input.script : null;
    const asWritten = typeof input[AS_WRITTEN_KEY] === "string" ? (input[AS_WRITTEN_KEY] as string) : script;
    const appliedBase = { toolName: part.toolName, scriptAsWritten: asWritten, hasAsWritten: typeof input[AS_WRITTEN_KEY] === "string" };
    if (script === null) {
      const message = "edit needs a script string.";
      return { doc, result: { ...base, output: { type: "error-text", value: serializeFailure(message) } }, applied: { ...appliedBase, isApplied: false, message } };
    }
    const compiled = compileEditScript({ doc, script });
    if (!compiled.isOk) {
      const message = formatEditScriptError(compiled.error);
      return { doc, result: { ...base, output: { type: "error-text", value: serializeFailure(message) } }, applied: { ...appliedBase, isApplied: false, message } };
    }
    return {
      doc: compiled.doc,
      result: { ...base, output: { type: "json", value: { status: "applied", changeCount: compiled.operations.length } } },
      applied: { ...appliedBase, isApplied: true, message: null },
    };
  }
  const action = getAction(chatActionRegistry, part.toolName);
  if (action?.kind === "content") {
    const dispatched = dispatchContentAction({
      registry: chatActionRegistry,
      doc,
      name: part.toolName,
      input: part.input,
      context: { caller: "tool", author: "agent", authorId: "bench", batchId: "bench-batch" },
    });
    const appliedBase = { toolName: part.toolName, scriptAsWritten: null, hasAsWritten: false };
    if (!dispatched.isOk) {
      const message = dispatched.errors.map((error) => error.message).join("; ");
      return { doc, result: { ...base, output: { type: "error-text", value: serializeFailure(message) } }, applied: { ...appliedBase, isApplied: false, message } };
    }
    return {
      doc: dispatched.doc,
      result: { ...base, output: { type: "json", value: { status: "applied", batchId: "bench-batch" } } },
      applied: { ...appliedBase, isApplied: true, message: null },
    };
  }
  const message = `${part.toolName} is not available in this bench.`;
  return {
    doc,
    result: { ...base, output: { type: "json", value: { status: "unavailable", note: message } } },
    applied: { toolName: part.toolName, isApplied: false, message, scriptAsWritten: null, hasAsWritten: false },
  };
}

/*
  ---------------------------------------------------------------------------
  One turn
  ---------------------------------------------------------------------------
*/

export interface TurnResult {
  conversation: string;
  level: MarkupLevel;
  turnId: string;
  user: string;
  status: "passed" | "failed" | "not-run";
  failureReason: string | null;
  requestCount: number;
  callCount: number;
  /*
    Re-asks by the repair hook (a tool input that failed validation, at
    level 2 also a refused translation).
  */
  repairHookAttempts: number;
  /*
    Edit or content calls that failed to compile or apply in the simulated
    browser and went back to the model as tool errors.
  */
  applyFailures: number;
  toolNames: string[];
  scriptsAsWritten: string[];
  applyErrors: string[];
  editCallsWithAsWritten: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cachedInputTokens: number;
  thoughtSignatureErrors: string[];
  missingSignatureWarningsOnModelCalls: number;
  missingSignatureWarningsOnFixtureCalls: number;
  templateIdsNamed: string[];
  unknownTemplateIds: string[];
  apiErrors: string[];
  callUsages: CallUsage[];
  finalReply: string;
}

function readAssistantText(messages: readonly ModelMessage[]): string {
  return messages
    .filter((message) => message.role === "assistant")
    .map((message) =>
      typeof message.content === "string" ? message.content : message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" "),
    )
    .join(" ")
    .trim();
}

function findUnresolvedToolCalls(messages: readonly ModelMessage[]): ToolCallPart[] {
  const resolvedIds = new Set(
    messages.flatMap((message) =>
      message.role === "tool" ? message.content.flatMap((part) => (part.type === "tool-result" ? [part.toolCallId] : [])) : [],
    ),
  );
  return messages.flatMap((message) =>
    message.role === "assistant" && typeof message.content !== "string"
      ? message.content.filter((part): part is ToolCallPart => part.type === "tool-call" && !resolvedIds.has(part.toolCallId))
      : [],
  );
}

function hasReplyTextInLastStep(messages: readonly ModelMessage[]): boolean {
  const lastAssistant = messages.findLast((message) => message.role === "assistant");
  if (lastAssistant === undefined || typeof lastAssistant.content === "string") return typeof lastAssistant?.content === "string";
  return lastAssistant.content.some((part) => part.type === "text" && part.text.trim().length > 0);
}

async function runTurn({
  conversation,
  turn,
  level,
  model,
  history,
  doc,
}: {
  conversation: ModelConversation;
  turn: ModelTurn;
  level: MarkupLevel;
  model: LanguageModel;
  history: ModelMessage[];
  doc: EmailDocument;
}): Promise<{ result: TurnResult; history: ModelMessage[]; doc: EmailDocument }> {
  runState.meter = createTurnMeter();
  const before = doc;
  let currentDoc = doc;
  let currentHistory: ModelMessage[] = [...history, { role: "user", content: turn.user }];
  let requestCount = 0;
  let repairHookAttempts = 0;
  let applyFailures = 0;
  const toolNames: string[] = [];
  const scriptsAsWritten: string[] = [];
  const applyErrors: string[] = [];
  let editCallsWithAsWritten = 0;
  let replyText = "";
  let hasStoppedOnQuota = false;

  for (let continuation = 0; continuation <= MAX_AUTO_CONTINUATIONS_PER_TURN; continuation += 1) {
    if (runState.isQuotaExhausted) {
      hasStoppedOnQuota = requestCount === 0;
      break;
    }
    const toolLoadedSkillNames = getMarkupSkillsLoadedByToolCalls(currentHistory);
    const routedSkillNames = [...new Set([...routeMarkupSkills(currentHistory), ...getSkillsUsedSinceLastUserMessage(currentHistory)])];
    const loadedSkillNames = new Set([...toolLoadedSkillNames, ...routedSkillNames]);
    const prompt = assembleMarkupPrompt({
      convertedMessages: compactHistory(currentHistory),
      doc: currentDoc,
      brandContextBlock: conversation.brand?.brandBlock ?? null,
      brandImageStyleBlock: conversation.brand?.brandImageStyleBlock ?? null,
      savedSectionsContext: null,
      htmlImportContextLine: null,
      routedSkillNames,
      toolLoadedSkillNames,
      markupLevel: level,
    });
    const tools = buildMarkupTools({ doc: currentDoc, level, loadedSkillNames });
    requestCount += 1;
    Object.assign(captureLabel, { conversation: conversation.name, turnId: turn.id, level, request: requestCount });
    let responseMessages: ModelMessage[];
    try {
      const generated = await generateText({
        model,
        system: prompt.system,
        messages: prompt.messages,
        tools,
        maxRetries: 0,
        stopWhen: stepCountIs(MAX_STEP_COUNT + 1),
        prepareStep: async () => {
          const activeTools = getMarkupActiveToolNames(loadedSkillNames);
          runState.stepToolSets.push({ conversation: `${conversation.name}#${level}`, level, toolSetKey: activeTools.join(",") });
          return { activeTools };
        },
        repairToolCall: createToolCallRepairer({
          model,
          schemaOnlyTools: buildRepairToolSet(
            level === 2 ? withLevel2BlockIdInputs({ tools: registrySchemaOnlyTools, doc: currentDoc }) : registrySchemaOnlyTools,
            tools,
          ),
          staticInstructions: prompt.system,
          telemetryContext: { operation: "chat.main", traceId: `bench-${turn.id}-${level}`, isMock: false },
          onRepairAttempt: () => {
            repairHookAttempts += 1;
          },
        }),
      });
      responseMessages = generated.response.messages;
    } catch (error) {
      if (error instanceof QuotaExhaustedError || runState.isQuotaExhausted) {
        hasStoppedOnQuota = requestCount === 1;
        break;
      }
      const text = readErrorText(error);
      if (!runState.meter.apiErrors.includes(text.slice(0, 300))) runState.meter.apiErrors.push(text.slice(0, 300));
      if (THOUGHT_SIGNATURE_PATTERN.test(text) && !runState.meter.thoughtSignatureErrors.some((item) => item === text.slice(0, 300))) {
        runState.meter.thoughtSignatureErrors.push(text.slice(0, 300));
      }
      break;
    }
    currentHistory = [...currentHistory, ...responseMessages];
    replyText = `${replyText} ${readAssistantText(responseMessages)}`.trim();
    for (const message of responseMessages) {
      if (message.role !== "assistant" || typeof message.content === "string") continue;
      for (const part of message.content) if (part.type === "tool-call") toolNames.push(part.toolName);
    }

    const unresolved = findUnresolvedToolCalls(responseMessages);
    if (unresolved.length === 0) break;
    const results: ToolResultPart[] = [];
    let isEverySuccessfulEdit = true;
    let hasClarification = false;
    for (const part of unresolved) {
      if (part.toolName === "askForClarification") hasClarification = true;
      const { doc: nextDoc, result, applied } = applyToolCall({ part, doc: currentDoc });
      currentDoc = nextDoc;
      results.push(result);
      if (applied.scriptAsWritten !== null) scriptsAsWritten.push(applied.scriptAsWritten);
      if (applied.hasAsWritten) editCallsWithAsWritten += 1;
      const isContentCall = part.toolName === EDIT_TOOL_NAME || getAction(chatActionRegistry, part.toolName)?.kind === "content";
      if (isContentCall && !applied.isApplied) {
        applyFailures += 1;
        if (applied.message !== null) applyErrors.push(`${part.toolName}: ${applied.message}`.slice(0, 400));
      }
      if (!(part.toolName === EDIT_TOOL_NAME && applied.isApplied)) isEverySuccessfulEdit = false;
    }
    currentHistory = [...currentHistory, { role: "tool", content: results }];
    /*
      use-flock-chat: askForClarification waits for the person; a step of
      successful edits that already carries the reply needs no "Done." call.
    */
    if (hasClarification) break;
    if (isEverySuccessfulEdit && hasReplyTextInLastStep(responseMessages)) break;
  }

  const meter = runState.meter;
  const failureReason = hasStoppedOnQuota ? null : turn.check({ before, after: currentDoc });
  return {
    result: {
      conversation: conversation.name,
      level,
      turnId: turn.id,
      user: turn.user,
      status: hasStoppedOnQuota ? "not-run" : failureReason === null ? "passed" : "failed",
      failureReason: hasStoppedOnQuota ? runState.quotaMessage : failureReason,
      requestCount,
      callCount: meter.callCount,
      repairHookAttempts,
      applyFailures,
      toolNames,
      scriptsAsWritten,
      applyErrors,
      editCallsWithAsWritten,
      inputTokens: meter.inputTokens,
      outputTokens: meter.outputTokens,
      reasoningTokens: meter.reasoningTokens,
      cachedInputTokens: meter.cachedInputTokens,
      thoughtSignatureErrors: meter.thoughtSignatureErrors,
      missingSignatureWarningsOnModelCalls: meter.missingSignatureWarningsOnModelCalls,
      missingSignatureWarningsOnFixtureCalls: meter.missingSignatureWarningsOnFixtureCalls,
      templateIdsNamed: meter.templateIdsNamed,
      unknownTemplateIds: meter.unknownTemplateIds,
      apiErrors: meter.apiErrors,
      callUsages: meter.callUsages,
      finalReply: replyText.slice(0, 400),
    },
    history: currentHistory,
    doc: currentDoc,
  };
}

/*
  ---------------------------------------------------------------------------
  Summary and report
  ---------------------------------------------------------------------------
*/

export interface LevelSummary {
  level: MarkupLevel;
  turnsRun: number;
  turnsNotRun: number;
  passed: number;
  successRate: number;
  meanRepairRounds: number;
  meanRepairHookAttempts: number;
  meanApplyFailures: number;
  meanRequestsPerTurn: number;
  meanInputTokens: number;
  /*
    Input tokens per model call, over every turn; and per turn over clean
    turns only (no repair re-ask, no compile or apply error, no API error),
    where both levels make the same calls and the difference is the view.
  */
  meanInputTokensPerCall: number;
  cleanTurns: number;
  meanInputTokensPerCleanTurn: number;
  meanInputTokensPerCallOnCleanTurns: number;
  meanOutputTokens: number;
  meanReasoningTokens: number;
  thoughtSignatureErrors: number;
  missingSignatureWarningsOnModelCalls: number;
  missingSignatureWarningsOnFixtureCalls: number;
  templateIdsNamed: number;
  unknownTemplateIds: number;
  apiErrors: number;
  /*
    Model calls per edit turn, repairs and continuations included.
  */
  meanCallsPerTurn: number;
  /*
    From usageMetadata.cachedContentTokenCount over every call.
  */
  cachedShare: number;
  meanCachedTokensPerCall: number;
  meanUncachedTokensPerCall: number;
  meanUncachedTokensPerTurn: number;
  callsWithCacheHitShare: number;
  /*
    Main-loop steps whose declared tools differ from the step before in the
    same conversation.
  */
  toolSetChanges: number;
  toolSetSteps: number;
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function isCleanTurn(result: TurnResult): boolean {
  return result.repairHookAttempts === 0 && result.applyFailures === 0 && result.apiErrors.length === 0 && result.callCount > 0;
}

function sumOf(results: readonly TurnResult[], key: "inputTokens" | "callCount"): number {
  return results.reduce((sum, result) => sum + result[key], 0);
}

function summarize(level: MarkupLevel, results: readonly TurnResult[]): LevelSummary {
  const run = results.filter((result) => result.level === level && result.status !== "not-run");
  const passed = run.filter((result) => result.status === "passed").length;
  const clean = run.filter(isCleanTurn);
  return {
    level,
    turnsRun: run.length,
    turnsNotRun: results.filter((result) => result.level === level && result.status === "not-run").length,
    passed,
    successRate: run.length === 0 ? 0 : passed / run.length,
    meanRepairRounds: mean(run.map((result) => result.repairHookAttempts + result.applyFailures)),
    meanRepairHookAttempts: mean(run.map((result) => result.repairHookAttempts)),
    meanApplyFailures: mean(run.map((result) => result.applyFailures)),
    meanRequestsPerTurn: mean(run.map((result) => result.requestCount)),
    meanInputTokens: mean(run.map((result) => result.inputTokens)),
    meanInputTokensPerCall: sumOf(run, "inputTokens") / Math.max(1, sumOf(run, "callCount")),
    cleanTurns: clean.length,
    meanInputTokensPerCleanTurn: mean(clean.map((result) => result.inputTokens)),
    meanInputTokensPerCallOnCleanTurns: sumOf(clean, "inputTokens") / Math.max(1, sumOf(clean, "callCount")),
    meanOutputTokens: mean(run.map((result) => result.outputTokens)),
    meanReasoningTokens: mean(run.map((result) => result.reasoningTokens)),
    thoughtSignatureErrors: run.reduce((sum, result) => sum + result.thoughtSignatureErrors.length, 0),
    missingSignatureWarningsOnModelCalls: run.reduce((sum, result) => sum + result.missingSignatureWarningsOnModelCalls, 0),
    missingSignatureWarningsOnFixtureCalls: run.reduce((sum, result) => sum + result.missingSignatureWarningsOnFixtureCalls, 0),
    templateIdsNamed: run.reduce((sum, result) => sum + result.templateIdsNamed.length, 0),
    unknownTemplateIds: run.reduce((sum, result) => sum + result.unknownTemplateIds.length, 0),
    apiErrors: run.reduce((sum, result) => sum + result.apiErrors.length, 0),
    ...summarizeTurnCaching(run),
    toolSetChanges: countToolSetChanges(runState.stepToolSets.filter((step) => step.level === level)),
    toolSetSteps: runState.stepToolSets.filter((step) => step.level === level).length,
  };
}

function summarizeTurnCaching(run: readonly TurnResult[]) {
  const caching = summarizeCaching(run.flatMap((result) => result.callUsages));
  return {
    meanCallsPerTurn: mean(run.map((result) => result.callCount)),
    cachedShare: caching.cachedShare,
    meanCachedTokensPerCall: caching.meanCachedTokensPerCall,
    meanUncachedTokensPerCall: caching.meanUncachedTokensPerCall,
    meanUncachedTokensPerTurn: mean(run.map((result) => result.inputTokens - result.cachedInputTokens)),
    callsWithCacheHitShare: caching.callsWithCacheHitShare,
  };
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function formatNumber(value: number, digits = 0): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ⏎ ");
}

function formatMarkdown({
  summaries,
  results,
  startedAt,
  totalCalls,
  quotaMessage,
}: {
  summaries: readonly LevelSummary[];
  results: readonly TurnResult[];
  startedAt: string;
  totalCalls: number;
  quotaMessage: string | null;
}): string {
  const lines = [
    "# Markup level 2: real model check",
    "",
    `Model \`${MODEL_ID}\`, run ${startedAt}, ${totalCalls} model calls in all (cap ${MAX_CALLS}). Generated by \`pnpm --filter web bench:markup-model\`; see bench/README.md.`,
    ...(quotaMessage === null ? [] : ["", `**The run stopped early:** ${quotaMessage}. Turns not run are left out of every rate below.`]),
    "",
    "| Measure | " + summaries.map((summary) => `Level ${summary.level}`).join(" | ") + " |",
    "| --- | " + summaries.map(() => "---").join(" | ") + " |",
    `| Edit success | ${summaries.map((summary) => `${formatPercent(summary.successRate)} (${summary.passed} of ${summary.turnsRun})`).join(" | ")} |`,
    `| Turns not run | ${summaries.map((summary) => summary.turnsNotRun).join(" | ")} |`,
    `| Mean repair rounds per turn | ${summaries.map((summary) => formatNumber(summary.meanRepairRounds, 2)).join(" | ")} |`,
    `| of which repair-hook re-asks | ${summaries.map((summary) => formatNumber(summary.meanRepairHookAttempts, 2)).join(" | ")} |`,
    `| of which compile or apply errors sent back | ${summaries.map((summary) => formatNumber(summary.meanApplyFailures, 2)).join(" | ")} |`,
    `| Mean requests per turn | ${summaries.map((summary) => formatNumber(summary.meanRequestsPerTurn, 2)).join(" | ")} |`,
    `| Mean input tokens per turn | ${summaries.map((summary) => formatNumber(summary.meanInputTokens)).join(" | ")} |`,
    `| Mean input tokens per model call | ${summaries.map((summary) => formatNumber(summary.meanInputTokensPerCall)).join(" | ")} |`,
    `| Clean turns (no repair, no error) | ${summaries.map((summary) => summary.cleanTurns).join(" | ")} |`,
    `| Mean input tokens per clean turn | ${summaries.map((summary) => formatNumber(summary.meanInputTokensPerCleanTurn)).join(" | ")} |`,
    `| Mean input tokens per call on clean turns | ${summaries.map((summary) => formatNumber(summary.meanInputTokensPerCallOnCleanTurns)).join(" | ")} |`,
    `| Model calls per edit turn | ${summaries.map((summary) => formatNumber(summary.meanCallsPerTurn, 2)).join(" | ")} |`,
    `| Cached share of input tokens | ${summaries.map((summary) => formatPercent(summary.cachedShare)).join(" | ")} |`,
    `| Mean cached tokens per call | ${summaries.map((summary) => formatNumber(summary.meanCachedTokensPerCall)).join(" | ")} |`,
    `| Mean uncached tokens per call | ${summaries.map((summary) => formatNumber(summary.meanUncachedTokensPerCall)).join(" | ")} |`,
    `| Mean uncached tokens per turn | ${summaries.map((summary) => formatNumber(summary.meanUncachedTokensPerTurn)).join(" | ")} |`,
    `| Calls with any cache hit | ${summaries.map((summary) => formatPercent(summary.callsWithCacheHitShare)).join(" | ")} |`,
    `| Steps whose tool set changed | ${summaries.map((summary) => `${summary.toolSetChanges} of ${summary.toolSetSteps}`).join(" | ")} |`,
    `| Mean output tokens per turn | ${summaries.map((summary) => formatNumber(summary.meanOutputTokens)).join(" | ")} |`,
    `| of which reasoning | ${summaries.map((summary) => formatNumber(summary.meanReasoningTokens)).join(" | ")} |`,
    `| Thought-signature API errors | ${summaries.map((summary) => summary.thoughtSignatureErrors).join(" | ")} |`,
    `| Missing-signature warnings on the model's own calls | ${summaries.map((summary) => summary.missingSignatureWarningsOnModelCalls).join(" | ")} |`,
    `| Missing-signature warnings on scripted fixture calls | ${summaries.map((summary) => summary.missingSignatureWarningsOnFixtureCalls).join(" | ")} |`,
    `| templateIds named / unknown | ${summaries.map((summary) => `${summary.templateIdsNamed} / ${summary.unknownTemplateIds}`).join(" | ")} |`,
    `| Other API errors | ${summaries.map((summary) => summary.apiErrors - summary.thoughtSignatureErrors).join(" | ")} |`,
    "",
    "## Turns",
    "",
    "| Level | Turn | Result | Requests | Calls | Repairs | In | Cached | Out | Tools | Why it failed |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...results.map(
      (result) =>
        `| ${result.level} | ${result.turnId} | ${result.status} | ${result.requestCount} | ${result.callCount} | ${result.repairHookAttempts + result.applyFailures} | ${formatNumber(result.inputTokens)} | ${formatNumber(result.cachedInputTokens)} | ${formatNumber(result.outputTokens)} | ${escapeCell(result.toolNames.join(", "))} | ${escapeCell(result.status === "failed" ? [result.failureReason, ...result.applyErrors, ...result.apiErrors].filter(Boolean).join("; ").slice(0, 300) : "")} |`,
    ),
    "",
  ];
  return lines.join("\n");
}

/*
  The level 1 ratchet (bench/markup-model-budgets.json). A partial run (a
  conversation filter, a turn limit or turns a quota cut off) is reported
  but never checked against or written to the budgets.
*/
function checkModelRatchet({ summaries, isFullRun }: { summaries: readonly LevelSummary[]; isFullRun: boolean }): void {
  const levelOne = summaries.find((summary) => summary.level === 1);
  if (levelOne === undefined || !isFullRun || levelOne.turnsNotRun > 0 || !existsSync(MODEL_BUDGETS_PATH)) {
    process.stdout.write("Ratchet not checked: not a full level 1 run.\n");
    return;
  }
  const measures: MarkupModelMeasures = {
    cachedShare: levelOne.cachedShare,
    callsPerEdit: levelOne.meanCallsPerTurn,
    editSuccessRate: levelOne.successRate,
  };
  const budgets = (JSON.parse(readFileSync(MODEL_BUDGETS_PATH, "utf8")) as { level1: MarkupModelBudgets }).level1;
  const failures = checkMarkupModelBudgets(measures, budgets);
  if (failures.length > 0) {
    throw new Error(
      `Markup model ratchet: ${failures.map((failure) => `${failure.key} measured ${failure.measured.toFixed(3)} against ${failure.budget}`).join("; ")}. See bench/README.md.`,
    );
  }
  if (IS_UPDATING_BUDGETS) {
    writeFileSync(MODEL_BUDGETS_PATH, `${JSON.stringify({ level1: tightenMarkupModelBudgets(measures, budgets) }, null, 2)}\n`);
  }
  process.stdout.write("Ratchet: level 1 is within its budgets.\n");
}

test(
  "markup level 1 vs level 2 against the real model",
  async () => {
    if (process.env.GOOGLE_GENERATIVE_AI_API_KEY === undefined || process.env.GOOGLE_GENERATIVE_AI_API_KEY === "") {
      throw new Error("bench:markup-model needs GOOGLE_GENERATIVE_AI_API_KEY (see bench/README.md).");
    }
    const baseModel = CAPTURE_FILE === "" ? google(MODEL_ID) : createGoogleGenerativeAI({ fetch: createCapturingFetch(CAPTURE_FILE) })(MODEL_ID);
    const model = wrapLanguageModel({ model: baseModel, middleware: meteringMiddleware });
    const startedAt = new Date().toISOString();
    const results: TurnResult[] = [];
    let turnBudget = TURN_LIMIT;

    /*
      Levels alternate per conversation, so a quota that runs out mid-run
      leaves both levels with comparable coverage.
    */
    const conversations = buildModelConversations().filter(
      (conversation) => CONVERSATION_FILTERS.length === 0 || CONVERSATION_FILTERS.some((filter) => conversation.name.includes(filter)),
    );
    for (const conversation of conversations) {
      const turns = conversation.turns.slice(0, Math.max(0, turnBudget));
      turnBudget -= turns.length;
      for (const level of LEVELS) {
        let history = conversation.seedHistory;
        let doc = conversation.doc;
        for (const turn of turns) {
          process.stdout.write(`[L${level}] ${conversation.name} · ${turn.id}\n`);
          const outcome = await runTurn({ conversation, turn, level, model, history, doc });
          results.push(outcome.result);
          history = outcome.history;
          doc = outcome.doc;
          process.stdout.write(
            `   ${outcome.result.status}${outcome.result.failureReason === null ? "" : ` (${outcome.result.failureReason})`} · calls ${outcome.result.callCount} · in ${outcome.result.inputTokens} · out ${outcome.result.outputTokens}${outcome.result.apiErrors.length === 0 ? "" : ` · API error: ${outcome.result.apiErrors[0]!.slice(0, 300)}`}\n`,
          );
        }
      }
    }

    const summaries = LEVELS.map((level) => summarize(level, results));
    mkdirSync(RESULTS_DIRECTORY, { recursive: true });
    const report = {
      modelId: MODEL_ID,
      startedAt,
      totalCalls: runState.totalCalls,
      maxCalls: MAX_CALLS,
      minIntervalMs: MIN_INTERVAL_MS,
      stoppedEarly: runState.quotaMessage,
      summaries,
      turns: results,
    };
    writeFileSync(JSON_PATH, `${JSON.stringify(report, null, 2)}\n`);
    const markdown = formatMarkdown({ summaries, results, startedAt, totalCalls: runState.totalCalls, quotaMessage: runState.quotaMessage });
    writeFileSync(MARKDOWN_PATH, markdown);
    process.stdout.write(`\n${markdown}\n`);
    checkModelRatchet({ summaries, isFullRun: CONVERSATION_FILTERS.length === 0 && TURN_LIMIT === Infinity });
  },
  3 * 60 * 60 * 1000,
);
