import { OpenTelemetry } from "@ai-sdk/otel";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { PostHogSpanProcessor } from "@posthog/ai/otel";
import { registerTelemetry, type Telemetry } from "ai";
import { after } from "next/server";

/**
 * PostHog AI Observability for the Vercel AI SDK (v7).
 *
 * The AI SDK reports every generateText / streamText / generateObject call to
 * `Telemetry` integrations. `@ai-sdk/otel` turns those into OpenTelemetry spans
 * and PostHog's span processor forwards them as `$ai_generation` / `$ai_span`
 * events, grouped by trace and `$ai_session_id`.
 *
 * Two ways a call reaches PostHog:
 *   - calls with no `telemetry.integrations` of their own use the integration
 *     registered globally here;
 *   - calls that pass per-call `integrations` (see model-telemetry.ts) REPLACE
 *     the global ones, so `posthogTelemetryIntegrations()` hands those call
 *     sites the same PostHog integration to list next to their own.
 *
 * Reading the project token is optional: with no token configured this module
 * is a no-op (with a warning outside production) and the app runs unchanged.
 */

const SERVICE_NAME = "flock-web";
const FLUSH_TIMEOUT_MS = 3000;

interface PostHogAiState {
  integrations: Telemetry[];
}

const STATE_KEY = Symbol.for("flock.posthog-ai");

function createState(): PostHogAiState {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (process.env.NODE_ENV === "test" || process.env.VITEST !== undefined) {
    return { integrations: [] };
  }
  if (!token) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
      );
    }
    return { integrations: [] };
  }

  const spanProcessor = new PostHogSpanProcessor({
    projectToken: token,
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
  });

  new NodeSDK({
    resource: resourceFromAttributes({ "service.name": SERVICE_NAME }),
    spanProcessors: [spanProcessor],
  }).start();

  const openTelemetry = new OpenTelemetry({
    enrichSpan: ({ runtimeContext }) => ({
      "posthog.distinct_id":
        typeof runtimeContext?.distinctId === "string" ? runtimeContext.distinctId : undefined,
      $ai_session_id:
        typeof runtimeContext?.sessionId === "string" ? runtimeContext.sessionId : undefined,
    }),
  });

  /*
    Route handlers are torn down per request, so queued spans must be flushed
    before the invocation ends. `after` runs once the response (including a
    streamed one) has finished, off the user's critical path. The wait is
    bounded and a failed flush is swallowed: PostHog being down must never
    affect an LLM call that succeeded.
  */
  const flushAfterRequest: Telemetry = {
    onStart: () => {
      const flush = () =>
        Promise.race([
          spanProcessor.forceFlush(),
          new Promise<void>((resolve) => setTimeout(resolve, FLUSH_TIMEOUT_MS)),
        ]).catch(() => undefined);
      try {
        after(flush);
      } catch {
        // Outside a request scope: fire and forget.
        void flush();
      }
    },
  };

  const integrations = [openTelemetry, flushAfterRequest];
  registerTelemetry(...integrations);
  return { integrations };
}

function getState(): PostHogAiState {
  const holder = globalThis as unknown as Record<symbol, PostHogAiState | undefined>;
  holder[STATE_KEY] ??= createState();
  return holder[STATE_KEY];
}

/*
  The PostHog integrations to list on a call that passes its own
  `telemetry.integrations`. Empty when PostHog is not configured.
*/
export function posthogTelemetryIntegrations(): Telemetry[] {
  return getState().integrations;
}

/*
  Runtime-context fields the integration forwards to PostHog. Pass as
  `telemetry.includeRuntimeContext`, with `runtimeContext: { distinctId, sessionId }`
  on generateText / streamText.
*/
export const POSTHOG_INCLUDED_RUNTIME_CONTEXT = {
  distinctId: true,
  sessionId: true,
} as const;

/*
  PostHog's `$ai_session_id` only accepts letters, numbers and `- _ ~ . @ ( ) ! ' : |`.
  Returns the id unchanged when valid, otherwise undefined (no session).
*/
export function toPostHogSessionId(raw: string | null | undefined): string | undefined {
  if (raw === null || raw === undefined) {
    return undefined;
  }
  return /^[A-Za-z0-9\-_~.@()!':|]+$/.test(raw) ? raw : undefined;
}
