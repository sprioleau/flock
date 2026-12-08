/*
  Next.js instrumentation hook — runs once when a server instance starts.
  Wires PostHog AI Observability (LLM traces) for the Node.js runtime.
*/
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  const { registerPostHogTracing } = await import("./lib/observability/posthog-tracing");
  registerPostHogTracing();
}
