import { toSlimVoiceInstructions, type VoicePromptVariant } from "@/lib/voice-mode/voice-prompt";
import { joinVoiceContextLines, type CanvasDraft } from "@/lib/voice-mode/voice-glossary";
import { api } from "@convex/_generated/api";
import { fetchAuthQuery } from "@/lib/auth/auth-server";
import { expandComponentInstances, type ActionContext, type BlockId, type EmailDocument } from "@flock/email-sdk";
import { getCanModelReadPictures } from "./provider";
import { attachPointedContext, type PointedContext } from "@/lib/pointing/pointed-context";
import type { SpokenReference } from "@/lib/voice-references/spoken-references-context";
import {
  convertToModelMessages,
  generateText,
  NoSuchToolError,
  stepCountIs,
  streamText,
  toUIMessageStream,
  type LanguageModel,
  type ModelMessage,
  type ToolCallRepairFunction,
  type ToolSet,
  type UIMessageStreamWriter,
} from "ai";
import type { FlockChatMessage } from "@/lib/chat-contract";
import { extractValidationIssues, hashIdentifier, logRecord } from "@/lib/observability/log";
import {
  createModelTelemetry,
  logToolInputRejected,
  logToolInputUnrepaired,
  type ModelTelemetryContext,
} from "@/lib/observability/model-telemetry";
import { createPostHogTelemetry } from "@/lib/observability/posthog-ai";
import { createChatErrorLogger } from "./errors";
import {
  MAX_MODEL_CALL_RETRIES,
  MAX_REPAIR_ATTEMPTS_PER_TOOL_CALL,
  MAX_STEP_COUNT,
  PIPELINE_VARIANT,
  type PipelineVariant,
} from "./constants";
import { resolveBrandContext } from "./brand-context";
import { resolveHtmlImportContext } from "./html-import-context";
import { expandGenerationBriefPart, resolveGenerationBrief } from "./generation-brief";
import { buildSavedSectionsContext } from "./saved-sections-context";
import { sanitizeModelToolCallInputs, sanitizeReplayedToolInputs } from "./replayed-tool-inputs";
import { resolveVerifiedCaller } from "./verified-caller";
import { assembleMarkupPrompt } from "./assemble-prompt";
import { compactHistory } from "./compact-history";
import { buildSystemContext } from "./system-context";
import {
  buildLoadedSkillsContext,
  buildSkillsStaticInstructions,
  createLoadSkillTool,
  getActiveToolNames,
  getSkillsLoadedByToolCalls,
  LOAD_SKILL_TOOL_NAME,
  routeSkills,
} from "./skills";
import {
  getSkillsUsedSinceLastUserMessage,
  resolveSkillRoute,
  startClefSkillRoute,
} from "@/lib/clef/chat-skill-route";
import type { ChargeImageCredits } from "./generate-image-command";
import { buildChatTools } from "./tools";
import { EDIT_TOOL_NAME, parseMarkupLevel, READ_BLOCK_TOOL_NAME } from "@flock/markup";
import {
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
} from "./markup-variant";
import { wrapModelWithTransientOverloadRetry } from "./transient-overload-retry";
import { buildRetryMessages, getHasActedSinceUserMessage, getIsFalseClaimGuardOn, guardFalseClaims, toReadableStream } from "./false-claim-guard";
import { wrapModelWithBudget } from "@/lib/model-budget";

/**
 * The chat pipeline (Phase 3.2) — natural language in, streamed validated
 * operations out.
 *
 * A/B seam: {@link runChatPipeline} dispatches on PIPELINE_VARIANT (see
 * constants.ts). Both variants implement the same
 * `(ChatPipelineInput) => Promise<void>` interface: consume the request, write
 * UI-message chunks through `input.writer`, resolve when the model stream has
 * been merged. "markup" is the default; "single-pass" and "skills" are built
 * and selectable; "triage-execute" is the documented drop-in slot.
 */

export interface ChatPipelineInput {
  model: LanguageModel;
  /*
    For the latency log line (the LanguageModel object hides its id).
  */
  modelId: string;
  isUsingMockModel: boolean;
  messages: FlockChatMessage[];
  doc: EmailDocument;
  selectedBlockId?: BlockId;
  /*
    What the person pointed at while dictating, resolved in the browser.
  */
  spokenReferences?: SpokenReference[];
  /*
    Areas dragged on the canvas and recorded messages, with their pictures.
  */
  pointedContext?: PointedContext;
  /*
    "voice" when the message was dictated in voice mode.
  */
  inputMode?: "typed" | "voice";
  /*
    Voice mode: the slimmer-prompt experiment arm (lib/voice-mode/voice-prompt.ts).
  */
  voicePromptVariant?: VoicePromptVariant;
  /*
    Voice mode: the drafts on the canvas, in reading order.
  */
  canvasDrafts?: CanvasDraft[];
  /*
    Chat/thread id from the client transport, used for op provenance.
  */
  threadId?: string;
  /*
    The calling browser's anonymous session id (from the same-origin session
    cookie), or null when absent. The generateImage executor registers every
    generation under this session's asset library (Content Studio Stage S).
  */
  sessionId: string | null;
  documentId?: string;
  /*
    Correlation id for this turn, minted by the route. Every observability
    record this turn produces — the main call, each repair round, each
    rejected tool input, the stream error — carries it, so one id pasted into
    Vercel Logs pulls the whole turn.
  */
  traceId: string;
  writer: UIMessageStreamWriter<FlockChatMessage>;
  /*
    Bills a generateImage call (credits per image, as in Flows). Absent in
    tests and benches, where generation goes unbilled.
  */
  chargeImageCredits?: ChargeImageCredits;
}

/*
  ---------------------------------------------------------------------------
  Validation gate, layer 2: one repair round-trip (Phase 3.3)
  ---------------------------------------------------------------------------
*/

interface CreateToolCallRepairerInput {
  model: LanguageModel;
  /*
    Tools WITHOUT execute() — a repair round must not re-run side effects.
    Only the failed call's own entry is ever sent to the model (see
    pickRepairTools), so this may hold every tool the turn can call.
  */
  schemaOnlyTools: ToolSet;
  staticInstructions: string;
  onRepairAttempt: () => void;
  /*
    Turn context, so every repair record correlates with the main call.
  */
  telemetryContext: ModelTelemetryContext;
}

/*
  The failed call's arguments as something the repair request can PHYSICALLY
  carry. `toolCall.input` at repair time is the provider's RAW argument text —
  for the calls that need repairing it is often a STRING (unparsed, sometimes
  a JSON-escaped envelope, sometimes truncated JSON). Embedding that string
  verbatim in a replayed assistant tool-call made the Google provider encode
  `function_call.args` as a protobuf-Struct-invalid string and the REPAIR
  REQUEST ITSELF was rejected (AI_APICallError inside AI_ToolCallRepairError —
  observed live, terminal). Parse to an object when possible; otherwise
  replay `{}` and carry the raw text inside the error prose instead.
*/
function toReplayableToolInput(rawInput: unknown): {
  input: Record<string, unknown>;
  unparseableRawText: string | null;
} {
  let current: unknown = rawInput;
  for (let unwrapAttempt = 0; unwrapAttempt < 2 && typeof current === "string"; unwrapAttempt++) {
    try {
      current = JSON.parse(current);
    } catch {
      break;
    }
  }
  if (typeof current === "object" && current !== null && !Array.isArray(current)) {
    return { input: current as Record<string, unknown>, unparseableRawText: null };
  }
  const rawText = typeof rawInput === "string" ? rawInput : JSON.stringify(rawInput);
  return { input: {}, unparseableRawText: rawText ?? "" };
}

/*
  A repair only needs the schema of the tool that failed: the model is asked
  to call THAT tool again. Sending the whole toolset made every repair round
  cost the full declaration set (about 79k tokens worst case) on a free-tier
  quota. Returns null when the tool is not declared (nothing to repair).
*/
export function pickRepairTools(schemaOnlyTools: ToolSet, toolName: string): ToolSet | null {
  const failedTool = schemaOnlyTools[toolName];
  return failedTool === undefined ? null : { [toolName]: failedTool };
}

/*
  Schema-only copies of every tool the turn can call, for repair rounds. The
  registry's own schema-only set (buildChatTools) is the base; tools the
  markup variant adds on top (edit, getBlock, loadSkill) are added with their
  execute stripped, so a failed `edit` call is repairable too.
*/
export function buildRepairToolSet(registrySchemaOnlyTools: ToolSet, tools: ToolSet): ToolSet {
  const extras = Object.entries(tools)
    .filter(([name]) => registrySchemaOnlyTools[name] === undefined)
    .map(([name, definition]) => [name, { ...definition, execute: undefined }] as const);
  return { ...registrySchemaOnlyTools, ...Object.fromEntries(extras) };
}

function readDocumentRow(documentId: string | undefined) {
  return fetchAuthQuery(api.documents.getDocumentByKey, { documentKey: documentId ?? "" });
}

/*
  Cap on raw argument text quoted back to the model in a repair prompt.
*/
const MAX_QUOTED_RAW_INPUT_LENGTH = 2_000;

/*
  repairToolCall hook: when the model emits a tool call that fails inputSchema
  validation (InvalidToolInputError → the SDK analogue of the registry's
  retryable `op_validation_failed`), re-ask the SAME model once, feeding the
  Zod error message back as a tool result — exactly the plan's "one repair
  round-trip with the error message".

  Terminal-equivalent cases return null, which lets the SDK degrade the call
  to an invalid-tool-call part: the client renders one failure chip, a
  tool-error result goes back to the model, and THE TURN CONTINUES — one
  unsalvageable call never fails the turn:
  - NoSuchToolError — a hallucinated tool name; per SDK guidance we do not
    guess a replacement (the registry's `unknown_action` stays retryable for
    DISPATCH, but at parse time there is no input worth repairing).
  - The repair budget (MAX_REPAIR_ATTEMPTS_PER_TOOL_CALL) is exhausted.
  - The re-ask did not produce a call to the same tool.
  - The re-ask itself failed (network, provider rejection). This hook must
    NEVER throw: a thrown repairer wraps into ToolCallRepairError and turns a
    one-call problem into a turn-level wall of JSON.
*/
export function createToolCallRepairer({
  model,
  schemaOnlyTools,
  staticInstructions,
  onRepairAttempt,
  telemetryContext,
}: CreateToolCallRepairerInput): ToolCallRepairFunction<ToolSet> {
  const repairAttemptCountsByToolCallId = new Map<string, number>();
  const repairTelemetryContext: ModelTelemetryContext = {
    ...telemetryContext,
    operation: "chat.repair",
  };

  return async ({ toolCall, messages, error }) => {
    const previousAttemptCount = repairAttemptCountsByToolCallId.get(toolCall.toolCallId) ?? 0;
    /*
      Fires on EVERY rejected tool call, before any decision about repairing
      it: the issue codes/paths and the offending payload are the whole
      diagnostic, and they were previously logged nowhere at all.
    */
    logToolInputRejected({
      context: telemetryContext,
      toolName: toolCall.toolName,
      toolCallId: toolCall.toolCallId,
      issues: extractValidationIssues(error),
      rejectedInput: toolCall.input,
      previousAttemptCount,
    });
    const logUnrepaired = (reason: Parameters<typeof logToolInputUnrepaired>[0]["reason"]) => {
      logToolInputUnrepaired({
        context: telemetryContext,
        toolName: toolCall.toolName,
        toolCallId: toolCall.toolCallId,
        reason,
      });
    };

    if (NoSuchToolError.isInstance(error)) {
      logUnrepaired("no_such_tool");
      return null;
    }
    if (previousAttemptCount >= MAX_REPAIR_ATTEMPTS_PER_TOOL_CALL) {
      logUnrepaired("repair_budget_exhausted");
      return null;
    }
    const repairTools = pickRepairTools(schemaOnlyTools, toolCall.toolName);
    if (repairTools === null) {
      logUnrepaired("no_such_tool");
      return null;
    }
    repairAttemptCountsByToolCallId.set(toolCall.toolCallId, previousAttemptCount + 1);
    onRepairAttempt();

    /*
      Re-ask strategy (bundled AI SDK docs, tools-and-tool-calling): replay
      the step's messages plus the failed call and its validation error as a
      tool result, and take the corrected call from the response. The failed
      call's args are re-encoded first (toReplayableToolInput) — the raw
      provider text must never ride in a tool-call slot.
    */
    const { input: replayableInput, unparseableRawText } = toReplayableToolInput(toolCall.input);
    const rawInputNote =
      unparseableRawText === null
        ? ""
        : `\nYour arguments were not valid JSON. They began: ${unparseableRawText.slice(0, MAX_QUOTED_RAW_INPUT_LENGTH)}`;
    const repairMessages: ModelMessage[] = [
      ...messages,
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: toolCall.toolCallId,
            toolName: toolCall.toolName,
            input: replayableInput,
            /*
              The failed call's thought signature rides along, so the
              re-ask replays the model's own call as it was.
            */
            ...(toolCall.providerMetadata === undefined ? {} : { providerOptions: toolCall.providerMetadata }),
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: toolCall.toolCallId,
            toolName: toolCall.toolName,
            output: {
              type: "text",
              value: `The tool input failed validation. ${error.message}${rawInputNote}\nCall ${toolCall.toolName} again with corrected input.`,
            },
          },
        ],
      },
    ];

    try {
      const repairResult = await generateText({
        model,
        system: staticInstructions,
        messages: repairMessages,
        tools: repairTools,
        maxRetries: MAX_MODEL_CALL_RETRIES,
        telemetry: {
          functionId: repairTelemetryContext.operation,
          integrations: [
            createModelTelemetry(repairTelemetryContext),
            createPostHogTelemetry(repairTelemetryContext),
          ],
        },
      });

      const repairedToolCall = repairResult.toolCalls.find(
        (candidate) => candidate.toolName === toolCall.toolName,
      );
      if (repairedToolCall === undefined) {
        logUnrepaired("repair_produced_no_call");
        return null;
      }
      /*
        The repaired call takes the failed call's place in the step, and so
        in history: it keeps that call's providerMetadata (Gemini's thought
        signature). Without it every later request replayed a signature-less
        call (the provider's skip sentinel and a warning each time).
      */
      const providerMetadata = toolCall.providerMetadata ?? repairedToolCall.providerMetadata;
      return {
        type: "tool-call",
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        input: JSON.stringify(repairedToolCall.input),
        ...(providerMetadata === undefined ? {} : { providerMetadata }),
      };
    } catch {
      /*
        Never throw (see the hook contract above): a failed re-ask degrades
        to "unrepaired" and the SDK's invalid-call path keeps the turn alive.
      */
      //
      /*
        The thrown value itself is NOT re-logged here — the repair call's own
        telemetry integration already emitted flock.model.failed for it with a
        classified error code. This record adds the thing that record cannot
        know: which tool call was abandoned as a result.
      */
      logUnrepaired("repair_request_failed");
      return null;
    }
  };
}

/*
  ---------------------------------------------------------------------------
  Variants: single-pass and skills (implemented)
  ---------------------------------------------------------------------------
*/

/*
  "skills" is single-pass with progressive disclosure layered on: the same
  streamText call, but only the core tools plus loaded skills are active on
  each step, and the prompt carries the core guidance plus a skill list
  instead of every tool's guidance. Everything else (context, repair,
  telemetry, streaming) is shared so the two stay comparable.
*/
type StreamingPipelineVariant = Extract<PipelineVariant, "single-pass" | "skills" | "markup">;

async function runStreamingPipeline(
  input: ChatPipelineInput,
  variant: StreamingPipelineVariant,
): Promise<void> {
  /*
    "markup" is the skills pipeline with block editing moved into one `edit`
    tool (markup-variant.ts), so everything gated on skills applies to it.
  */
  const isUsingMarkup = variant === "markup";
  const isUsingSkills = variant === "skills" || isUsingMarkup;
  const {
    model,
    modelId,
    isUsingMockModel,
    messages,
    doc: requestDoc,
    selectedBlockId,
    spokenReferences,
    pointedContext,
    inputMode,
    voicePromptVariant,
    canvasDrafts,
    threadId,
    sessionId,
    documentId,
    traceId,
    writer,
  } = input;
  /*
    The browser sends the document as stored. The markup variant reads
    component instances as <component> and <use>; the other variants only
    know ordinary blocks, so they get every instance expanded (the browser
    store writes their edits back as overrides). The same object when the
    document has no components.
  */
  const doc = isUsingMarkup ? requestDoc : expandComponentInstances(requestDoc);

  const requestStartMs = performance.now();
  let firstChunkMs: number | undefined;
  let repairAttemptCount = 0;

  const telemetryContext: ModelTelemetryContext = {
    operation: "chat.main",
    traceId,
    isMock: isUsingMockModel,
    sessionHash: hashIdentifier(sessionId),
    conversationId: threadId ?? null,
  };

  /*
    Clef skill routing starts FIRST, before the setup batch below, so its
    round trip overlaps work the turn does anyway (lib/clef/chat-skill-route).
  */
  const pendingClefRoute = isUsingMarkup
    ? startClefSkillRoute({ messages, isMockRun: isUsingMockModel })
    : null;

  /*
    Sanitized FIRST and once: `resolveGenerationBrief` identifies the part it
    expands by identity, so it has to see the very array being converted.
  */
  const sanitizedMessages = sanitizeReplayedToolInputs(messages);
  /*
    Brand social links + saved sections ride the FRESH context layer only
    (both fail soft to null; fetched concurrently — same Convex deployment).
    The generation brief joins them: it is one more per-request Convex read
    (the SOURCE draft of an "Ideate"/"Add design variation" send), and null for
    every ordinary typed message.
  */
  //
  /*
    `resolveVerifiedCaller` joins the same batch rather than running before it:
    it is one more Convex read against the same deployment, and the tools are
    not built until every member of this batch has landed anyway.
  */
  /*
    ONE read of the document row for the whole POST: brand context (canvas id
    for the kit) and the HTML import report both come off it. Lazy, so a turn
    that names no document never reads, and shared, so two consumers cost one
    Convex round trip. A failure rejects for both and each fails soft itself.
  */
  let documentRowRead: ReturnType<typeof readDocumentRow> | undefined;
  const readSharedDocumentRow = () => (documentRowRead ??= readDocumentRow(documentId));
  const [
    resolvedBrandContext,
    savedSectionsContext,
    generationBrief,
    verifiedCaller,
    htmlImportContextLine,
  ] =
    await Promise.all([
      resolveBrandContext({ sessionId, documentId, readDocument: readSharedDocumentRow }),
      buildSavedSectionsContext({ sessionId }),
      resolveGenerationBrief({ messages: sanitizedMessages, targetDoc: doc }),
      resolveVerifiedCaller(),
      resolveHtmlImportContext({ documentId, readDocument: readSharedDocumentRow }),
    ]);

  /*
    Provenance for everything this turn dispatches (op-log ready, Phase 4), and
    the ONE place the agent path says who is asking.

    Two fields, two different questions, and the whole point is that they are
    not the same field. `authorId` is the DISPLAY author — a thread id, or
    "flock-agent" when there is no thread — self-asserted here and nowhere
    verified, which is exactly what attribution needs and exactly what
    authorization must not be built on. `verifiedCaller` is the server's own
    answer, resolved above from the caller's signed Convex token, and it is what
    an action declaring `requiresVerifiedCaller` reads.

    STAMPED LAST, deliberately, mirroring how `buildDispatchContext` stamps
    `undoOwnerId` after its provenance spread. Nothing caller-supplied is spread
    into this literal today; writing the trustworthy field last means nothing
    caller-supplied could move it if something ever were. The request body
    reaches this object through `threadId` and through no other field.
  */
  const actionContext: ActionContext = {
    caller: "tool",
    authorId: threadId ?? "flock-agent",
    author: "agent",
    batchId: crypto.randomUUID(),
    threadId,
    verifiedCaller,
  };

  const {
    tools: registryTools,
    schemaOnlyTools,
    toolApproval,
  } = buildChatTools({
    writer,
    actionContext,
    doc,
    sessionId,
    ...(documentId === undefined ? {} : { documentId }),
    isUsingMockModel,
    brandGenerationContext: resolvedBrandContext?.generation ?? null,
    ...(input.chargeImageCredits === undefined ? {} : { chargeImageCredits: input.chargeImageCredits }),
  });
  /*
    Filled from the history and the pre-router below, then by loadSkill
    calls during the turn; prepareStep reads it before every step.
  */
  const loadedSkillNames = new Set<string>();
  /*
    The markup spelling, read ONCE per request: the document view, the
    getBlock tool and the edit tool's translator all take this one value,
    so what the model reads and how its edits are read always agree.
    Level 1 unless FLOCK_MARKUP_LEVEL=2.
  */
  const markupLevel = parseMarkupLevel(process.env.FLOCK_MARKUP_LEVEL);
  /*
    Level 2 shows only short ids, so every registry tool that takes a block
    id reads short ids too (withLevel2BlockIdInputs), in the turn's tools and
    in the schema-only copies repair rounds declare.
  */
  const isUsingLevel2Ids = isUsingMarkup && markupLevel === 2;
  const markupRegistryTools = Object.fromEntries(
    Object.entries(registryTools).filter(([name]) => !TOOLS_REPLACED_BY_EDIT.has(name)),
  );
  const tools: ToolSet = isUsingMarkup
    ? orderMarkupTools({
        ...(isUsingLevel2Ids ? withLevel2BlockIdInputs({ tools: markupRegistryTools, doc }) : markupRegistryTools),
        [EDIT_TOOL_NAME]: markupLevel === 2 ? createLevel2EditTool(doc) : createEditTool(),
        [READ_BLOCK_TOOL_NAME]: createReadBlockTool(doc, markupLevel),
        [LOAD_SKILL_TOOL_NAME]: createMarkupLoadSkillTool(loadedSkillNames),
      })
    : isUsingSkills
      ? { ...registryTools, [LOAD_SKILL_TOOL_NAME]: createLoadSkillTool(loadedSkillNames) }
      : registryTools;
  /*
    Voice mode's notes for the turn: read the message as speech, and the
    drafts on the canvas in order. What the message pointed at travels on
    the message itself (attachPointedContext), never here, so it is sent
    once.
  */
  const voiceContextLine = joinVoiceContextLines({
    inputMode,
    canvasDrafts,
    activeDocumentId: documentId,
    spokenReferencesContextLine: null,
  });
  /*
    Message order for Gemini implicit context caching: static system text
    FIRST (stable prefix), conversation next, per-request document context as
    the LAST user message (fresh tokens that never invalidate the prefix).
  */
  //
  /*
    ignoreIncompleteToolCalls guards against dangling tool calls, which would
    otherwise throw AI_MissingToolResultsError (Spike C finding 2). The reason
    is NOT the one this comment used to give ("the client does not report apply
    results back") — it does: use-flock-chat's onToolCall applies each content
    op and reports the outcome with addToolOutput, which is also what closes
    the auto-continuation loop. What still arrives incomplete is narrower: a
    call the client never got to apply (a turn abandoned mid-stream) and
    askForClarification, which deliberately ends the turn with no result
    because it is waiting on the person.
  */
  //
  /*
    sanitizeReplayedToolInputs runs FIRST because it is the only thing standing
    between a previously REJECTED tool call and the provider: its raw argument
    text rides the history as a string, and Gemini rejects the whole request
    (400, protobuf Struct) rather than the one call. See that module's header.
    The generic is passed EXPLICITLY: `messages` is declared as
    `Array<Omit<UI_MESSAGE, "id">>`, and inference through `Omit` cannot
    recover the message type, so it would fall back to the base `UIMessage` and
    hand `convertDataPart` a widened `data: unknown` part. Naming it keeps the
    hook's parameter as this app's own discriminated data-part union.
  */
  const convertedMessages = sanitizeModelToolCallInputs(
    await convertToModelMessages<FlockChatMessage>(sanitizedMessages, {
      tools,
      ignoreIncompleteToolCalls: true,
      /*
        The seam where a minimal human sentence and the targeted generation brief
        become one user turn. Every other data part keeps being dropped, exactly
        as it was when no hook was passed at all.
      */
      convertDataPart: (part) => expandGenerationBriefPart({ part, brief: generationBrief }),
    }),
  );

  /*
    Approval collection (collectToolApprovals) only runs when the FINAL
    message is a tool message; appending the doc context after it would
    silently skip approved executions (e.g. sendTestEmail). An approval
    resubmission round is just completing already-approved calls, so it
    doesn't need fresh document context — skip the append in that case.
  */
  const toolLoadedSkillNames = isUsingMarkup
    ? getMarkupSkillsLoadedByToolCalls(convertedMessages)
    : isUsingSkills
      ? getSkillsLoadedByToolCalls(convertedMessages)
      : [];
  /*
    Markup: Clef picks the skills, with the regex as the fallback when Clef
    is unconfigured, slow or failing. Skills whose tools this turn already
    called stay on, so a continuation request never loses a tool mid-turn.
  */
  const routedSkillNames = isUsingMarkup
    ? [
        ...new Set([
          ...(
            await resolveSkillRoute({
              pending: pendingClefRoute,
              regexSkillNames: routeMarkupSkills(convertedMessages),
              telemetry: {
                traceId,
                distinctId: telemetryContext.sessionHash ?? null,
                conversationId: threadId ?? null,
              },
            })
          ).skillNames,
          ...getSkillsUsedSinceLastUserMessage(convertedMessages),
        ]),
      ]
    : isUsingSkills
      ? routeSkills(convertedMessages)
      : [];
  for (const name of [...toolLoadedSkillNames, ...routedSkillNames]) loadedSkillNames.add(name);
  /*
    After routing, so a block's own words never switch a skill on.
  */
  const pointedMessages = attachPointedContext({
    messages: convertedMessages,
    context: pointedContext,
    spokenReferences,
    activeDocumentId: documentId,
    canReadPictures: getCanModelReadPictures({ modelId }),
  });
  /*
    Markup assembles through the pure seam (assemble-prompt.ts) so the
    token scoreboard measures exactly what is sent. The other variants keep
    their inline composition.
  */
  let staticInstructions: string;
  let modelMessages: ModelMessage[];
  if (isUsingMarkup) {
    /*
      Skills were detected above from the FULL history, so the turn cap in
      compactHistory can never switch a loaded skill's tools off.
    */
    const assembledPrompt = assembleMarkupPrompt({
      convertedMessages: compactHistory(pointedMessages),
      doc,
      selectedBlockId,
      brandContextBlock: resolvedBrandContext?.block ?? null,
      brandImageStyleBlock: resolvedBrandContext?.imageStyleBlock ?? null,
      savedSectionsContext,
      htmlImportContextLine,
      voiceContextLine,
      routedSkillNames,
      toolLoadedSkillNames,
      markupLevel,
    });
    staticInstructions =
      inputMode === "voice" && voicePromptVariant === "slim"
        ? toSlimVoiceInstructions(assembledPrompt.system)
        : assembledPrompt.system;
    modelMessages = assembledPrompt.messages;
  } else {
    const { staticInstructions: singlePassStaticInstructions, documentContext: baseDocumentContext } =
      buildSystemContext({
        doc,
        selectedBlockId,
        brandContextLine: resolvedBrandContext?.block ?? null,
        savedSectionsContext,
        htmlImportContextLine,
        voiceContextLine,
      });
    staticInstructions = isUsingSkills
      ? buildSkillsStaticInstructions(singlePassStaticInstructions)
      : singlePassStaticInstructions;
    const documentContext = isUsingSkills
      ? `${baseDocumentContext}\n\n${buildLoadedSkillsContext({ routedSkillNames, toolLoadedSkillNames })}`
      : baseDocumentContext;
    const hasTrailingToolMessage = convertedMessages.at(-1)?.role === "tool";
    modelMessages = hasTrailingToolMessage
      ? pointedMessages
      : [...pointedMessages, { role: "user", content: documentContext }];
  }

  /*
    Real models go through the shared model budget (lib/model-budget.ts) on
    EVERY provider round trip: each tool-loop step and each repair re-ask
    reserves one token at chat priority. The budget sits INSIDE the overload
    retry, so a retried 503 pays for its second attempt too. A denied call
    throws a rate-limit error that is never retried.
  */
  const modelWithTransientOverloadRetry = isUsingMockModel
    ? model
    : wrapModelWithTransientOverloadRetry(wrapModelWithBudget(model, { priority: "chat" }));

  const streamOptions = {
    model: modelWithTransientOverloadRetry,
    system: staticInstructions,
    tools,
    toolApproval,
    maxRetries: MAX_MODEL_CALL_RETRIES,
    /*
      Skills get one extra step for the loadSkill call the router missed.
    */
    stopWhen: stepCountIs(isUsingSkills ? MAX_STEP_COUNT + 1 : MAX_STEP_COUNT),
    ...(isUsingSkills
      ? {
          prepareStep: async () => ({
            activeTools: isUsingMarkup
              ? getMarkupActiveToolNames(loadedSkillNames)
              : getActiveToolNames(loadedSkillNames),
          }),
        }
      : {}),
    /*
      Every provider round-trip inside this streamText — including the ones
      the tool loop makes on later steps — emits flock.model.call /
      flock.model.failed through here.
    */
    telemetry: {
      functionId: telemetryContext.operation,
      integrations: [
        createModelTelemetry(telemetryContext),
        createPostHogTelemetry(telemetryContext),
      ],
    },
    repairToolCall: createToolCallRepairer({
      model: modelWithTransientOverloadRetry,
      schemaOnlyTools: buildRepairToolSet(
        isUsingLevel2Ids ? withLevel2BlockIdInputs({ tools: schemaOnlyTools, doc }) : schemaOnlyTools,
        tools,
      ),
      staticInstructions,
      telemetryContext,
      onRepairAttempt: () => {
        repairAttemptCount += 1;
      },
    }),
    onChunk: ({ chunk }) => {
      /*
        "start"/"start-step" are synthetic local chunks emitted before the
        provider responds — skip them so ttft measures real first output.
      */
      const isPreResponseChunk = chunk.type === "start" || chunk.type === "start-step";
      if (!isPreResponseChunk) {
        firstChunkMs ??= performance.now();
      }
    },
    /*
      Per-request latency/cost log line (plan §4.4 brought forward): one JSON
      object per request on stdout — greppable, ingestible.
    */
    onEnd: ({ finishReason, usage, toolCalls }) => {
      logRecord({
        tag: "flock.chat.request",
        variant,
        ...(isUsingSkills ? { loadedSkills: [...loadedSkillNames] } : {}),
        traceId,
        sessionHash: telemetryContext.sessionHash,
        model: modelId,
        isMock: isUsingMockModel,
        ttftMs: firstChunkMs === undefined ? null : Math.round(firstChunkMs - requestStartMs),
        totalMs: Math.round(performance.now() - requestStartMs),
        toolCallCount: toolCalls.length,
        /*
          The names, not just the count — "which tool does the model get
          wrong most often" is unanswerable without them.
        */
        toolNames: toolCalls.map((toolCall) => toolCall.toolName),
        repairAttemptCount,
        finishReason,
        usage,
      });
    },
  } satisfies Omit<Parameters<typeof streamText<ToolSet>>[0], "messages" | "prompt">;
  const result = streamText({ ...streamOptions, messages: modelMessages });
  /*
    A fresh request that has changed nothing yet is guarded against a
    reply that reports a change without making one (false-claim-guard.ts).
  */
  const isGuarded = getIsFalseClaimGuardOn() && convertedMessages.at(-1)?.role === "user" && !getHasActedSinceUserMessage(convertedMessages);
  const stream = isGuarded
    ? toReadableStream(
        guardFalseClaims({
          stream: result.stream,
          retry: (heldText) => streamText({ ...streamOptions, messages: buildRetryMessages({ messages: modelMessages, heldText }) }).stream,
          report: ({ outcome, heldText }) => logRecord({ tag: "flock.chat.falseClaim", traceId, model: modelId, outcome, heldText: heldText.slice(0, 200) }),
        }),
      )
    : result.stream;

  writer.merge(
    toUIMessageStream<ToolSet, FlockChatMessage>({
      stream,
      tools,
      /*
        Model-stream errors funnel through here (createUIMessageStream's
        onError only sees pipeline/setup failures).
      */
      onError: createChatErrorLogger({ traceId, source: "model-stream" }),
    }),
  );
}

/*
  ---------------------------------------------------------------------------
  Variant: triage-execute (A/B slot — NOT built)
  ---------------------------------------------------------------------------
*/

/**
 * Two-step variant (plan §3.2 option a): a cheap triage call classifies the
 * request and selects the relevant block types/actions; the execute call then
 * receives only those schemas (smaller toolset, tighter validation). Implement
 * with the same contract as {@link runSinglePassPipeline} — reuse
 * buildChatTools (filtered), buildSystemContext, and the repairer — then set
 * FLOCK_PIPELINE_VARIANT=triage-execute to compare latency via the
 * flock.chat.request log lines.
 */
async function runTriageExecutePipeline(): Promise<void> {
  throw new Error(
    'Pipeline variant "triage-execute" is not implemented yet — unset FLOCK_PIPELINE_VARIANT or pick another variant.',
  );
}

const chatPipelinesByVariant: Record<PipelineVariant, (input: ChatPipelineInput) => Promise<void>> =
  {
    "single-pass": (input) => runStreamingPipeline(input, "single-pass"),
    skills: (input) => runStreamingPipeline(input, "skills"),
    markup: (input) => runStreamingPipeline(input, "markup"),
    "triage-execute": runTriageExecutePipeline,
  };

/*
  Run the flag-selected pipeline variant for one request.
*/
export async function runChatPipeline(input: ChatPipelineInput): Promise<void> {
  await chatPipelinesByVariant[PIPELINE_VARIANT](input);
}
