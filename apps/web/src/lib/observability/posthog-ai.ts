import { OpenTelemetry } from "@ai-sdk/otel";
import {
  context as otelContext,
  trace,
  type Span,
  type Tracer,
} from "@opentelemetry/api";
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
      otherwise the hashed anonymous session, otherwise the Flock trace id
      (background work with no caller: one request is one session). Every
      trace carries one.
    - The trace is the AI SDK's own: one root span per generateText /
      streamText / generateObject call, so one chat turn is one trace and its
      tool-loop steps and tool runs are its children.
    - `flock_trace_id` / `flock_operation` — correlate a PostHog trace with
      the `flock.*` log lines for the same request.
    - `flock_is_mock` — a deterministic mock run. Its model id has no price
      and its token counts are invented, so filter it out of cost views.

  TRACE ROOTS. PostHog turns a span into `$ai_trace` only when it has NO
  parent. The AI SDK starts its operation span (`invoke_agent …`) in the
  active context, which inside a route handler is Next.js's own HTTP span.
  The span processor drops that non-AI parent, but the child still names it,
  so every operation arrived as a parented `$ai_span` and PostHog recorded no
  `$ai_trace` at all (hence "No traces include $ai_session_id"). See
  createTraceRootTracer.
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

export function createPostHogTelemetry(
  context: ModelTelemetryContext,
  tracer: Tracer = trace.getTracer("gen_ai"),
): Telemetry {
  const distinctId = context.sessionHash ?? undefined;
  const sessionId =
    toValidSessionId(context.conversationId) ?? distinctId ?? toValidSessionId(context.traceId);
  return new FlushingOpenTelemetry({
    tracer: createTraceRootTracer(tracer),
    enrichSpan: () => ({
      ...(distinctId === undefined ? {} : { "posthog.distinct_id": distinctId }),
      ...(sessionId === undefined ? {} : { $ai_session_id: sessionId }),
      flock_trace_id: context.traceId,
      flock_operation: context.operation,
      flock_is_mock: context.isMock,
    }),
  });
}

/*
  Spans this module started, so a nested call (the tool-call repairer runs a
  generateText inside the chat's streamText) stays inside its parent's trace
  instead of starting a new one.
*/
const aiSdkSpans = new WeakSet<Span>();

/*
  The AI SDK passes an explicit parent context for every child span (step,
  model call, tool) and none for the operation span. So: no context given and
  no AI SDK span active means this is the start of an AI operation, and it is
  started as a NEW trace root rather than under whatever framework span happens
  to be active.
*/
export function createTraceRootTracer(tracer: Tracer): Tracer {
  /*
    The OTel Tracer signature, taken as one tuple (lint caps parameters at 2).
  */
  function startSpan(...[name, options = {}, parent]: Parameters<Tracer["startSpan"]>): Span {
    const activeSpan = parent === undefined ? trace.getSpan(otelContext.active()) : undefined;
    const isTraceRoot =
      parent === undefined && (activeSpan === undefined || !aiSdkSpans.has(activeSpan));
    const span = isTraceRoot
      ? tracer.startSpan(name, { ...options, root: true })
      : tracer.startSpan(name, options, parent);
    aiSdkSpans.add(span);
    return span;
  }
  return {
    startSpan,
    startActiveSpan: tracer.startActiveSpan.bind(tracer),
  };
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
