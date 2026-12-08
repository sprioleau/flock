import { SeverityNumber, logs } from "@opentelemetry/api";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { PostHogSpanProcessor } from "@posthog/ai/otel";
import { after } from "next/server";
import { resolveConsoleLogLevel } from "./console-log-severity";

/*
  PostHog over OpenTelemetry, Node.js runtime only: src/instrumentation.ts
  imports this behind a NEXT_RUNTIME check. One SDK carries two signals.

  TRACES → AI Observability. PostHogSpanProcessor exports only AI spans
  (gen_ai.* / ai.*) and drops every other span Next.js or the SDK creates.
  The processor is parked on globalThis so the telemetry integration in
  ./posthog-ai.ts can flush it at the end of a request without importing the
  Node-only SDK into route bundles.

  LOGS → PostHog Logs, over OTLP to `/i/v1/logs`. The server already writes
  structured `flock.*` lines with console.info/warn/error (./model-telemetry.ts
  and friends), so console is bridged rather than every call site rewritten:
  each line still prints to stdout (Vercel's own log view keeps working) and
  is also emitted as an OTel log record.
*/

declare global {
  var flockPostHogLogFlush: (() => Promise<void>) | undefined;
}

export function registerPostHogTracing(): void {
  const projectToken =
    process.env.POSTHOG_PROJECT_TOKEN ?? process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  if (!projectToken) {
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once POSTHOG_PROJECT_TOKEN is configured",
      );
    }
    return;
  }
  const host = process.env.POSTHOG_HOST ?? "https://us.i.posthog.com";

  const posthogSpanProcessor = new PostHogSpanProcessor({ projectToken, host });
  const logRecordProcessor = new BatchLogRecordProcessor({
    exporter: new OTLPLogExporter({
      url: `${host.replace(/\/+$/, "")}/i/v1/logs`,
      headers: { Authorization: `Bearer ${projectToken}` },
    }),
    scheduledDelayMillis: 1_000,
  });

  new NodeSDK({
    resource: resourceFromAttributes({
      "service.name": "flock-web",
      "deployment.environment": process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "unknown",
    }),
    spanProcessors: [posthogSpanProcessor],
    logRecordProcessors: [logRecordProcessor],
  }).start();

  /* Declared in ./posthog-ai.ts. */
  globalThis.flockPostHogSpanProcessor = posthogSpanProcessor;
  globalThis.flockPostHogLogFlush = () => logRecordProcessor.forceFlush();

  bridgeConsoleToPostHogLogs();
}

const CONSOLE_LEVELS = [
  ["debug", SeverityNumber.DEBUG, "DEBUG"],
  ["log", SeverityNumber.INFO, "INFO"],
  ["info", SeverityNumber.INFO, "INFO"],
  ["warn", SeverityNumber.WARN, "WARN"],
  ["error", SeverityNumber.ERROR, "ERROR"],
] as const;

function bridgeConsoleToPostHogLogs(): void {
  const logger = logs.getLogger("flock-web");
  for (const [method, severityNumber, severityText] of CONSOLE_LEVELS) {
    const original = console[method].bind(console);
    console[method] = (...args: unknown[]) => {
      original(...args);
      try {
        const level = resolveConsoleLogLevel({ severityNumber, severityText }, args);
        if (level === null) {
          return;
        }
        logger.emit({
          severityNumber: level.severityNumber,
          severityText: level.severityText,
          body: formatConsoleArgs(args),
          attributes: readStructuredAttributes(args),
        });
        scheduleLogFlush();
      } catch {
        // A logging failure must never break the code that logged.
      }
    };
  }
}

/*
  Serverless instances can be frozen once the response is sent, which would
  strand batched records. Flush after the response when there is a request
  scope; outside one (startup, crons) the batch timer sends them.
*/
function scheduleLogFlush(): void {
  const flush = globalThis.flockPostHogLogFlush;
  if (flush === undefined) {
    return;
  }
  try {
    after(() => flush().catch(() => {}));
  } catch {
    // No request scope: the batch timer sends the record.
  }
}

function formatConsoleArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === "string") {
        return arg;
      }
      if (arg instanceof Error) {
        return arg.stack ?? `${arg.name}: ${arg.message}`;
      }
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(" ");
}

/*
  Top-level primitive fields of an object argument (or of a one-line JSON
  record) become filterable log attributes in PostHog.
*/
function readStructuredAttributes(args: unknown[]): Record<string, string | number | boolean> {
  const attributes: Record<string, string | number | boolean> = {};
  for (const rawArg of args) {
    /*
      lib/observability/log.ts writes each record as ONE line of JSON with a
      leading `tag`; parse it back so the tag and fields are filterable.
    */
    let arg: unknown = rawArg;
    if (typeof rawArg === "string" && rawArg.startsWith("{")) {
      try {
        arg = JSON.parse(rawArg);
      } catch {
        continue;
      }
    }
    if (arg === null || typeof arg !== "object" || Array.isArray(arg) || arg instanceof Error) {
      continue;
    }
    for (const [key, value] of Object.entries(arg)) {
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        attributes[key] = value;
      }
    }
  }
  return attributes;
}
