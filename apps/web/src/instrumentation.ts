import type { Instrumentation } from "next";

/*
  Next.js instrumentation hook — runs once when a server instance starts.
  Wires PostHog for the Node.js runtime: AI Observability (LLM traces) and
  Logs ride one OpenTelemetry SDK (lib/observability/posthog-tracing.ts).
*/
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  const { registerPostHogTracing } = await import("./lib/observability/posthog-tracing");
  registerPostHogTracing();
}

/*
  PostHog Error Tracking for the server: every error Next.js sees in a
  Server Component, route handler or server action. Linked to the browser's
  PostHog person and session when the request carries its cookie.
*/
export async function onRequestError(
  ...[error, request, context]: Parameters<Instrumentation.onRequestError>
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }
  try {
    const { getPostHogServer, readBrowserPostHogIds, readPostHogToken } = await import(
      "./lib/observability/posthog-server"
    );
    const posthog = getPostHogServer();
    const token = readPostHogToken();
    if (posthog === null || token === undefined) {
      return;
    }
    const cookieHeader = request.headers.cookie;
    const ids = readBrowserPostHogIds(
      Array.isArray(cookieHeader) ? cookieHeader.join("; ") : cookieHeader,
      token,
    );
    posthog.captureException(error, {
      distinctId: ids?.distinctId,
      properties: {
        ...(ids?.sessionId === undefined ? {} : { $session_id: ids.sessionId }),
        path: request.path,
        method: request.method,
        router_kind: context.routerKind,
        route_path: context.routePath,
        route_type: context.routeType,
      },
    });
    await posthog.flush();
  } catch {
    /*
      Reporting an error must never become a second error.
    */
  }
}
