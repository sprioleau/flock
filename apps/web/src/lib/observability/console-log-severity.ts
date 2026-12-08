import { SeverityNumber } from "@opentelemetry/api";

/*
  Which console lines the PostHog Logs bridge forwards, and at what level.

  Node prints its own process warnings through console.error, formatted as
  `(node:<pid>) <Name>Warning: <message>`. Without this filter every cold start
  shipped `ExperimentalWarning: vm.USE_MAIN_CONTEXT_DEFAULT_LOADER ...` to
  PostHog as an ERROR, drowning the real errors (8 of the first 9 records).

    - ExperimentalWarning: runtime noise we cannot act on. Not forwarded at all
      (it still prints to stdout, so Vercel's log view keeps it).
    - Any other Node process warning (DeprecationWarning, MaxListenersExceeded
      ...): forwarded, but as WARN. A warning is never an error.
    - Everything else: the level of the console method that wrote it.
*/

export interface ConsoleLevel {
  severityNumber: SeverityNumber;
  severityText: string;
}

const NODE_WARNING_LINE = /^\(node:\d+\) (\w*Warning)\b/;
const WARN_LEVEL: ConsoleLevel = { severityNumber: SeverityNumber.WARN, severityText: "WARN" };

/*
  The level to forward a console line at, or null to keep it out of PostHog.
*/
export function resolveConsoleLogLevel(level: ConsoleLevel, args: unknown[]): ConsoleLevel | null {
  const warningName = readNodeWarningName(args);
  if (warningName === null) {
    return level;
  }
  if (warningName === "ExperimentalWarning") {
    return null;
  }
  return level.severityNumber > SeverityNumber.WARN ? WARN_LEVEL : level;
}

function readNodeWarningName(args: unknown[]): string | null {
  const first = args[0];
  if (typeof first === "string") {
    return NODE_WARNING_LINE.exec(first)?.[1] ?? null;
  }
  /*
    `process.emitWarning` hands listeners a Warning (an Error subclass) whose
    name carries the kind.
  */
  if (first instanceof Error && first.name.endsWith("Warning")) {
    return first.name;
  }
  return null;
}
