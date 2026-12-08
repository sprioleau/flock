import { InvalidToolInputError, NoSuchToolError } from "ai";
import { serializeChatError } from "@/lib/chat-contract";
import {
  classifyModelError,
  extractValidationIssues,
  logFailure,
  summarizeError,
  toFailureSignature,
  truncateJson,
  unwrapThrown,
  type ModelErrorCode,
} from "@/lib/observability/log";
import { TerminalChatError } from "./tools";

/*
  Shape stream-level failures into the structured error-part payload
  (ChatErrorPayload in chat-contract.ts).

  Wired into BOTH error funnels — createUIMessageStream({ onError }) for
  pipeline/setup failures AND toUIMessageStream({ onError }) for errors inside
  the model stream — because each helper defaults to an opaque
  "An error occurred." otherwise.
*/

/*
  Which of the two funnels produced a record.
*/
export type ChatErrorSource = "model-stream" | "pipeline";

export interface ChatErrorLoggerInput {
  /*
    The turn's correlation id (see ChatPipelineInput.traceId).
  */
  traceId: string;
  source: ChatErrorSource;
}

/*
  Build the funnel's onError handler, bound to the turn's trace id.

  The previous implementation did `console.error("[flock.chat] stream error:",
  error)` — a raw Error object, which Vercel renders as a multi-line blob that
  cannot be searched, filtered, or counted. This emits one JSON line instead,
  carrying a stable `errorCode` to count on and, for the validation failures
  that dominate this path, the Zod issue codes and paths.
*/
export function createChatErrorLogger({
  traceId,
  source,
}: ChatErrorLoggerInput): (error: unknown) => string {
  /*
    One failure, one record. The AI SDK invokes a stream funnel's onError
    TWICE for a single failure — once with the Error object and once with the
    already-formatted string — which was visible in the first live run as two
    flock.chat.streamFailed lines for one broken tool call. The handler is
    built per request, so this set never outlives the turn.
  */
  const loggedSignatures = new Set<string>();

  return (error: unknown) => {
    const summary = summarizeError(error);
    const issues = extractValidationIssues(error);
    const signature = toFailureSignature(error);
    if (loggedSignatures.has(signature)) {
      return toChatErrorText(error);
    }
    loggedSignatures.add(signature);
    logFailure({
      tag: "flock.chat.streamFailed",
      traceId,
      source,
      errorCode: summary.code,
      errorName: summary.name,
      statusCode: summary.statusCode,
      message: summary.message,
      /*
        For a provider rejection this is the only field that says WHICH part of
        the request was refused — see ErrorSummary.providerDetail.
      */
      providerDetail: summary.providerDetail,
      issueCount: issues.length,
      issueCodes: issues.length === 0 ? undefined : issues.map((issue) => issue.code),
      issuePaths: issues.length === 0 ? undefined : issues.map((issue) => issue.path),
    });
    return toChatErrorText(error);
  };
}

/*
  Which classified error codes mean "the model's tool call did not fit the
  tool's schema" — i.e. the failures that are retryable from the user's
  perspective (rephrase and go again) once the repair round-trip is spent.
*/
const TOOL_CALL_VALIDATION_ERROR_CODES: ReadonlySet<ModelErrorCode> = new Set<ModelErrorCode>([
  "invalid_tool_input",
  "no_such_tool",
]);

/*
  Whether a value handed to a stream funnel describes a tool-input validation
  failure.

  The marker check alone is NOT enough, and that is the bug this exists to
  close. When a tool call fails its inputSchema and the repair round-trip does
  not rescue it, the AI SDK's parseToolCall returns an `invalid: true`
  tool-call part carrying the real InvalidToolInputError, and the stream then
  ALSO emits a `tool-error` part whose `error` has been flattened with
  getErrorMessage() — Error.prototype.toString(), a plain STRING. The chat UI
  renders THAT part (ToolPartChip's "output-error" state), so the value this
  funnel classifies for the chip is a string, and
  `InvalidToolInputError.isInstance` is false for it by construction. Live,
  that turned every rejected scaffoldSection into a terminal "stream_error".

  classifyModelError already reads the name back off the stringified form
  ("AI_InvalidToolInputError: …") — see toFailureSignature, which documents the
  SDK's double report — so routing through it covers both shapes with no
  second copy of the name vocabulary.
*/
function isToolCallValidationFailure(error: unknown): boolean {
  if (InvalidToolInputError.isInstance(error) || NoSuchToolError.isInstance(error)) {
    return true;
  }
  return TOOL_CALL_VALIDATION_ERROR_CODES.has(classifyModelError(error));
}

/*
  Serialize a stream-level failure into the client's structured payload. The
  raw error stays server-side; the client gets codes and human sentences only.
*/
export function toChatErrorText(error: unknown): string {
  if (error instanceof TerminalChatError) {
    return serializeChatError({
      kind: "flock-chat-error",
      failureKind: "terminal",
      errors: error.errors.map(({ code, message }) => ({ code, message })),
    });
  }
  const isToolCallValidationError = isToolCallValidationFailure(error);
  return serializeChatError({
    kind: "flock-chat-error",
    failureKind: isToolCallValidationError ? "retryable" : "terminal",
    errors: [
      {
        code: isToolCallValidationError ? "op_validation_failed" : toStreamErrorCode(error),
        message: toRawErrorMessage(error),
      },
    ],
  });
}

/*
  The most a provider response body may add to the raw message. The quota
  metric and RetryInfo the client reads sit near the start of Gemini's body.
*/
const MAX_PROVIDER_BODY_CHARS = 2_000;

/*
  Stream failures the client words differently. The message stays the raw
  text (the client only offers it behind "Copy error details"); the code is
  what lets the client pick the right sentence without guessing from text
  that lost its HTTP status on the way.
*/
export type StreamErrorCode =
  | "provider_rate_limited"
  | "provider_rejected"
  | "network_failed"
  | "stream_error";

function readStatusCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const status = (error as { statusCode?: unknown }).statusCode;
  return typeof status === "number" ? status : undefined;
}

/*
  A RetryError (the SDK gave up after its own retries) wraps the provider
  failure that actually explains the turn.
*/
function unwrapProviderError(thrown: unknown): unknown {
  const error = unwrapThrown(thrown);
  if (typeof error === "object" && error !== null && "lastError" in error) {
    const lastError = (error as { lastError?: unknown }).lastError;
    if (lastError !== undefined && lastError !== null) {
      return lastError;
    }
  }
  return error;
}

export function toStreamErrorCode(thrown: unknown): StreamErrorCode {
  const error = unwrapProviderError(thrown);
  const modelErrorCode = classifyModelError(error);
  if (modelErrorCode === "rate_limited") {
    return "provider_rate_limited";
  }
  if (modelErrorCode === "network_failed") {
    return "network_failed";
  }
  const statusCode = readStatusCode(error);
  /*
    Only a 4xx means the provider refused THIS request. A 5xx is the provider
    having a bad moment, which the client words as a generic failure.
  */
  if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
    return "provider_rejected";
  }
  return "stream_error";
}

/*
  The raw text kept for "Copy error details": the message plus, for a
  provider failure, its response body (Gemini's quota metric and RetryInfo
  live there when the message is terse).
*/
function toRawErrorMessage(thrown: unknown): string {
  const message = thrown instanceof Error ? thrown.message : String(thrown);
  const providerError = unwrapProviderError(thrown);
  if (typeof providerError !== "object" || providerError === null) {
    return message;
  }
  const responseBody = (providerError as { responseBody?: unknown }).responseBody;
  if (responseBody === undefined || responseBody === null || responseBody === "") {
    return message;
  }
  const bodyText = truncateJson(responseBody, MAX_PROVIDER_BODY_CHARS);
  return message.includes(bodyText) ? message : `${message}\n\n${bodyText}`;
}
