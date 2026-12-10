import type { ModelErrorCode } from "@/lib/observability/log";

/*
  A failed agent check → what the person is told. Stored on the
  personaRunFailures row and shown on the agent's card with Try again.
  Plain words only: the error code and the provider's text stay in the
  `flock.personas.failed` log line.
*/

export type PersonaRunFailureReason = "busy" | "timeout" | "unreadable" | "unknown";

export interface PersonaRunFailure {
  reason: PersonaRunFailureReason;
  message: string;
}

/*
  The model provider was overloaded (and stayed so through the short
  retries in transient-retry.ts). Stored under the "busy" reason (no new
  Convex literal) with its own words, because "taking a short break so chat
  stays quick" is the shared-budget story, not this one.
*/
export const PROVIDER_OVERLOADED_MESSAGE =
  "The AI model is overloaded right now. Try again in a minute.";

const FAILURE_MESSAGES: Record<PersonaRunFailureReason, string> = {
  busy: "Agents are taking a short break so chat stays quick. Try again in a minute.",
  timeout: "The check took too long to finish.",
  unreadable: "The check came back in a form Flock couldn't read.",
  unknown: "Something went wrong during the check.",
};

function reasonForErrorCode(errorCode: ModelErrorCode): PersonaRunFailureReason {
  switch (errorCode) {
    case "rate_limited":
    case "retry_exhausted":
      return "busy";
    case "timeout":
    case "aborted":
      return "timeout";
    case "no_object_generated":
    case "type_validation_failed":
      return "unreadable";
    default:
      return "unknown";
  }
}

export function describePersonaRunFailure(
  input:
    | { kind: "budget" }
    | { kind: "error"; errorCode: ModelErrorCode; isProviderOverloaded?: boolean },
): PersonaRunFailure {
  if (input.kind === "error" && input.isProviderOverloaded === true) {
    return { reason: "busy", message: PROVIDER_OVERLOADED_MESSAGE };
  }
  const reason = input.kind === "budget" ? "busy" : reasonForErrorCode(input.errorCode);
  return { reason, message: FAILURE_MESSAGES[reason] };
}
