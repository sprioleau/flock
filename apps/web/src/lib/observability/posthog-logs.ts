import { SeverityNumber, type Logger } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { after } from "next/server";

/**
 * PostHog Logs for the server (OpenTelemetry OTLP over HTTP).
 *
 * SCOPE. Only lines written through `logToPostHog` leave the process. This is a
 * dedicated logger on its own `LoggerProvider`: it is NOT registered as the global
 * OpenTelemetry logger provider and nothing is attached to `console` or to
 * `logRecord` (src/lib/observability/log.ts), so the app's existing logs keep going
 * to stdout/stderr only.
 *
 * To also route the existing single-line JSON records (`logRecord`) into PostHog, add
 * one call inside `logRecord` in log.ts, e.g.
 *   `logToPostHog(severity === "error" ? "error" : "info", { body: record.tag, attributes: { ...record } })`.
 * Review what those records carry first (see the redaction contract in log.ts).
 *
 * Reading the project token and host is optional: with either missing this module is
 * a no-op (with a warning outside production) and the app runs unchanged.
 */

const SERVICE_NAME = "flock-web";
const LOGGER_NAME = "flock-web.posthog";
const FLUSH_TIMEOUT_MS = 3000;

export type PostHogLogLevel = "info" | "warn" | "error";
export type PostHogLogAttributes = Record<string, string | number | boolean | undefined>;

interface PostHogLogState {
  logger: Logger | null;
  provider: LoggerProvider | null;
}

const STATE_KEY = Symbol.for("flock.posthog-logs");

function createState(): PostHogLogState {
  const disabled: PostHogLogState = { logger: null, provider: null };
  if (process.env.NODE_ENV === "test" || process.env.VITEST !== undefined) {
    return disabled;
  }

  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim().replace(/\/+$/, "");
  const missing = [
    token ? null : "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN",
    host ? null : "NEXT_PUBLIC_POSTHOG_HOST",
  ].filter((name): name is string => name !== null);
  if (missing.length > 0 || !token || !host) {
    if (process.env.NODE_ENV !== "production") {
      for (const name of missing) {
        console.warn(
          `${name} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${name} is configured`,
        );
      }
    }
    return disabled;
  }

  const provider = new LoggerProvider({
    resource: resourceFromAttributes({ "service.name": SERVICE_NAME }),
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: `${host}/i/v1/logs`,
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        }),
      }),
    ],
  });
  // Taken from the provider built above, not from the global `logs` API.
  return { logger: provider.getLogger(LOGGER_NAME), provider };
}

function getState(): PostHogLogState {
  const holder = globalThis as unknown as Record<symbol, PostHogLogState | undefined>;
  holder[STATE_KEY] ??= createState();
  return holder[STATE_KEY];
}

const SEVERITY: Record<PostHogLogLevel, SeverityNumber> = {
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

/**
 * Emit one purpose-written log line to PostHog Logs. Never throws, never waits.
 *
 * Pass `flush: true` from a request scope (route handler / server action) so the
 * batch is sent after the response via `after()`, off the critical path. Without it
 * the batch processor sends on its own timer. Never put secrets, request bodies or
 * user data in `attributes`.
 */
export function logToPostHog(
  level: PostHogLogLevel,
  {
    body,
    attributes = {},
    flush: shouldFlush = false,
  }: { body: string; attributes?: PostHogLogAttributes; flush?: boolean },
): void {
  try {
    const { logger, provider } = getState();
    if (logger === null || provider === null) {
      return;
    }

    const cleaned: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== undefined) {
        cleaned[key] = value;
      }
    }
    logger.emit({
      body,
      severityNumber: SEVERITY[level],
      severityText: level.toUpperCase(),
      attributes: cleaned,
    });

    if (shouldFlush) {
      const flush = () =>
        Promise.race([
          provider.forceFlush(),
          new Promise<void>((resolve) => setTimeout(resolve, FLUSH_TIMEOUT_MS)),
        ]).catch(() => undefined);
      try {
        after(flush);
      } catch {
        // Outside a request scope: fire and forget.
        void flush();
      }
    }
  } catch {
    // Log export must never fail or stall the app's own work.
  }
}
