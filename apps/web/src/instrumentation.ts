import type { Instrumentation } from "next";

// Starts PostHog AI Observability for the AI SDK so every model call without its own
// telemetry integrations is traced too. Calls that pass integrations list it themselves.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  try {
    const { posthogTelemetryIntegrations } = await import("@/lib/observability/posthog-ai");
    posthogTelemetryIntegrations();
  } catch {
    // AI observability must never stop the server from booting.
  }

  try {
    // Emit and move on: the batch processor sends in the background, boot never waits.
    const { logToPostHog } = await import("@/lib/observability/posthog-logs");
    logToPostHog("info", {
      body: "flock_server_started",
      attributes: { node_env: process.env.NODE_ENV ?? "unknown" },
    });
  } catch {
    // Log export must never stop the server from booting.
  }
}

// Reports errors thrown in Server Components, Route Handlers and Server Actions to PostHog.
export const onRequestError: Instrumentation.onRequestError = async (error) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!token) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
      );
    }
    return;
  }

  try {
    const { PostHog } = await import("posthog-node");
    const posthog = new PostHog(token, {
      host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
      flushAt: 1,
      flushInterval: 0,
      requestTimeout: 2000,
      fetchRetryCount: 0,
    });
    posthog.captureException(error);
    await posthog.shutdown(3000);
  } catch {
    // Error reporting must never fail the request.
  }
};
