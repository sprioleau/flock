import { OpenTelemetry } from "@ai-sdk/otel";
import type { Telemetry } from "ai";
import { after } from "next/server";
import type { ModelTelemetryContext } from "./model-telemetry";

/*
  PostHog AI Observability — the telemetry-integration half.

  `createPostHogTelemetry(context)` is the AI SDK's OpenTelemetry integration
  with PostHog identity attached to every span it emits (the PostHog span
  processor registered in ./posthog-tracing.ts turns those spans into
  `$ai_generation` / `$ai_span` events).

  WHY PER-CALL AND NOT `registerTelemetry`. Every call site already passes
  `telemetry.integrations` (see ./model-telemetry.ts), and a per-call list
  REPLACES the globally registered one. So this integration rides in the same
  list as the logging one, and closes over the call's context instead of
  relying on `runtimeContext` (which generateObject does not carry).

  Identity:
    - `posthog.distinct_id` — the hashed anonymous session id (the same
      non-reversible tag the logs use as `sessionHash`; never the raw id).
    - `$ai_session_id` — the chat thread when there is one (one conversation),
      otherwise the hashed anonymous session.
    - The trace is the AI SDK's own: one root span per generateText /
      streamText / generateObject call, so one chat turn is one trace and its
      tool-loop steps and tool runs are its children.
    - `flock_trace_id` / `flock_operation` — correlate a PostHog trace with
      the `flock.*` log lines for the same request.
*/

declare global {
  var flockPostHogSpanProcessor: { forceFlush(): Promise<void> } | undefined;
}

/*
  Serverless instances are frozen once the response is done, which would strand
  queued spans. Flush after the response (Next's `after`), and never let a
  flush failure surface to the app. Outside a request scope (tests, scripts)
  `after` throws; flush directly then.
*/
function flushPostHogSpans(): void {
  const processor = globalThis.flockPostHogSpanProcessor;
  if (processor === undefined) {
    return;
  }
  const flush = (): Promise<void> => processor.forceFlush().catch(() => {});
  try {
    after(flush);
  } catch {
    void flush();
  }
}

class FlushingOpenTelemetry extends OpenTelemetry {
  onEnd(event: Parameters<OpenTelemetry["onEnd"]>[0]): void {
    super.onEnd(event);
    flushPostHogSpans();
  }

  onAbort(event: Parameters<OpenTelemetry["onAbort"]>[0]): void {
    super.onAbort(event);
    flushPostHogSpans();
  }

  onError(error: unknown): void {
    super.onError(error);
    flushPostHogSpans();
  }
}

export function createPostHogTelemetry(context: ModelTelemetryContext): Telemetry {
  const distinctId = context.sessionHash ?? undefined;
  const sessionId = toValidSessionId(context.conversationId) ?? distinctId;
  return new FlushingOpenTelemetry({
    enrichSpan: () => ({
      ...(distinctId === undefined ? {} : { "posthog.distinct_id": distinctId }),
      ...(sessionId === undefined ? {} : { $ai_session_id: sessionId }),
      flock_trace_id: context.traceId,
      flock_operation: context.operation,
    }),
  });
}

/*
  PostHog accepts letters, numbers and `- _ ~ . @ ( ) ! ' : |` in a session id.
  Anything else in a thread id is replaced so the id still groups the turns of
  one conversation instead of being rejected.
*/
function toValidSessionId(value: string | null | undefined): string | undefined {
  if (value === undefined || value === null || value.length === 0) {
    return undefined;
  }
  return value.replace(/[^A-Za-z0-9\-_~.@()!':|]/g, "_");
}
