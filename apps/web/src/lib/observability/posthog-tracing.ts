import { resourceFromAttributes } from "@opentelemetry/resources";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { PostHogSpanProcessor } from "@posthog/ai/otel";

/*
  PostHog AI Observability — the OpenTelemetry half. Node.js runtime only:
  src/instrumentation.ts imports this behind a NEXT_RUNTIME check.

  PostHogSpanProcessor exports only AI spans (gen_ai.* / ai.*) and drops every
  other span Next.js or the SDK creates. The processor is parked on globalThis
  so the telemetry integration in ./posthog-ai.ts can flush it at the end of a
  request without importing the Node-only SDK into route bundles.
*/
export function registerPostHogTracing(): void {
  const projectToken = process.env.POSTHOG_PROJECT_TOKEN;
  if (!projectToken) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_PROJECT_TOKEN is configured",
      );
    }
    return;
  }

  const posthogSpanProcessor = new PostHogSpanProcessor({
    projectToken,
    host: process.env.POSTHOG_HOST,
  });

  new NodeSDK({
    resource: resourceFromAttributes({ "service.name": "flock-web" }),
    spanProcessors: [posthogSpanProcessor],
  }).start();

  /* Declared in ./posthog-ai.ts. */
  globalThis.flockPostHogSpanProcessor = posthogSpanProcessor;
}
