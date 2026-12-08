import type { Context, Span, Tracer } from "@opentelemetry/api";
import { generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";
import type { ModelTelemetryContext } from "./model-telemetry";
import { createPostHogTelemetry, createTraceRootTracer } from "./posthog-ai";

/*
  What PostHog's OTel ingestion reads off each span: its attributes, whether
  it was forced to be a trace root, and whether it was given a parent.
*/
interface RecordedSpan {
  name: string;
  attributes: Record<string, unknown>;
  isRoot: boolean;
  hasParent: boolean;
}

function createRecordingTracer(): { tracer: Tracer; spans: RecordedSpan[] } {
  const spans: RecordedSpan[] = [];
  function startSpan(...[name, options = {}, parent]: Parameters<Tracer["startSpan"]>): Span {
    const recorded: RecordedSpan = {
      name,
      attributes: { ...options.attributes },
      isRoot: options.root === true,
      hasParent: parent !== undefined,
    };
    spans.push(recorded);
    const span: Span = {
      spanContext: () => ({ traceId: "0".repeat(32), spanId: "1".repeat(16), traceFlags: 1 }),
      setAttribute: (key, value) => {
        recorded.attributes[key] = value;
        return span;
      },
      setAttributes: (attributes) => {
        Object.assign(recorded.attributes, attributes);
        return span;
      },
      addEvent: () => span,
      addLink: () => span,
      addLinks: () => span,
      setStatus: () => span,
      updateName: () => span,
      end: () => {},
      isRecording: () => true,
      recordException: () => {},
    };
    return span;
  }
  const tracer: Tracer = {
    startSpan,
    startActiveSpan: () => {
      throw new Error("not used by the AI SDK integration");
    },
  };
  return { tracer, spans };
}

const geminiModel = new MockLanguageModelV4({
  provider: "google.generative-ai",
  modelId: "gemini-3.5-flash-lite",
  doGenerate: async () => ({
    content: [{ type: "text", text: "Looks good." }],
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: { total: 1200, noCache: 1200, cacheRead: undefined, cacheWrite: undefined },
      outputTokens: { total: 80, text: 80, reasoning: undefined },
    },
    warnings: [],
  }),
});

async function runOneCall(context: ModelTelemetryContext): Promise<RecordedSpan[]> {
  const { tracer, spans } = createRecordingTracer();
  await generateText({
    model: geminiModel,
    prompt: "Review this email.",
    telemetry: { integrations: [createPostHogTelemetry(context, tracer)] },
  });
  return spans;
}

describe("createPostHogTelemetry", () => {
  it("starts each AI operation as its own trace root so PostHog records an $ai_trace", async () => {
    const spans = await runOneCall({ operation: "chat.main", traceId: "t1", isMock: false });
    const [operationSpan, ...childSpans] = spans;
    expect(operationSpan).toMatchObject({ name: "invoke_agent gemini-3.5-flash-lite", isRoot: true });
    expect(childSpans.length).toBeGreaterThan(0);
    for (const child of childSpans) {
      expect(child).toMatchObject({ isRoot: false, hasParent: true });
    }
  });

  it("gives the generation span the model, provider and token counts PostHog prices", async () => {
    const spans = await runOneCall({ operation: "chat.main", traceId: "t1", isMock: false });
    const generation = spans.find((span) => span.attributes["gen_ai.operation.name"] === "chat");
    expect(generation?.attributes).toMatchObject({
      "gen_ai.request.model": "gemini-3.5-flash-lite",
      "gen_ai.provider.name": "gcp.gemini",
      "gen_ai.usage.input_tokens": 1200,
      "gen_ai.usage.output_tokens": 80,
    });
  });

  it("puts the conversation's session id and the caller's distinct id on every span", async () => {
    const spans = await runOneCall({
      operation: "chat.main",
      traceId: "t1",
      isMock: false,
      sessionHash: "abc1234",
      conversationId: "thread/42",
    });
    for (const span of spans) {
      expect(span.attributes).toMatchObject({
        $ai_session_id: "thread_42",
        "posthog.distinct_id": "abc1234",
        flock_trace_id: "t1",
        flock_operation: "chat.main",
      });
    }
  });

  it("falls back to the caller's session, then to the trace id, so no trace lacks a session", async () => {
    const withCaller = await runOneCall({
      operation: "personas.review",
      traceId: "t2",
      isMock: false,
      sessionHash: "abc1234",
    });
    expect(withCaller[0].attributes.$ai_session_id).toBe("abc1234");

    const background = await runOneCall({ operation: "brandKit.extract", traceId: "t3", isMock: false });
    expect(background[0].attributes.$ai_session_id).toBe("t3");
    expect(background[0].attributes["posthog.distinct_id"]).toBeUndefined();
  });

  it("marks mock runs so their invented usage can be filtered out of cost", async () => {
    const spans = await runOneCall({ operation: "chat.main", traceId: "t4", isMock: true });
    expect(spans[0].attributes.flock_is_mock).toBe(true);
  });
});

describe("createTraceRootTracer", () => {
  it("passes an explicit parent through untouched", () => {
    const { tracer, spans } = createRecordingTracer();
    const parent = {} as Context;
    createTraceRootTracer(tracer).startSpan("step 1", {}, parent);
    expect(spans[0]).toMatchObject({ isRoot: false, hasParent: true });
  });
});
