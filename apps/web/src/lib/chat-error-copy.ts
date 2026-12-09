/*
  User-facing copy for a chat turn that failed before the AI could answer.

  The raw provider text (a Gemini quota dump, a 400 body, a fetch failure) is
  never shown. The one exception is a JSON error response from the chat
  route itself, whose `message` is written for people: that is shown as is. It is classified here into a short title, an optional detail
  line and whether retrying makes sense. The raw text stays available to the
  caller for a "Copy error details" action only.
*/

export type ChatErrorKind =
  | "out_of_credits"
  | "server_message"
  | "daily_limit"
  | "rate_limited"
  | "provider_rejected"
  | "network_failed"
  | "unknown";

export interface ChatErrorCopy {
  kind: ChatErrorKind;
  title: string;
  detail?: string;
  canRetry: boolean;
  retryAfterMs?: number;
}

export interface ChatErrorCopyInput {
  /*
    The structured payload code from the chat route, when there is one
    (provider_rate_limited, provider_rejected, network_failed, stream_error).
  */
  code?: string;
  rawText: string;
  /*
    The clock a reset time is measured against (tests pin it).
  */
  nowMs?: number;
}

const MS_PER_SECOND = 1_000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;

const NETWORK_PATTERN =
  /failed to fetch|fetch failed|networkerror|network request failed|load failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|internet connection appears to be offline|\boffline\b/i;
const RATE_LIMIT_PATTERN = /\b429\b|RESOURCE_EXHAUSTED|quota|rate.?limit|too many requests/i;
const DAILY_QUOTA_PATTERN = /per.?day|PerDay|daily/i;
const REJECTED_PATTERN =
  /\b400\b|INVALID_ARGUMENT|FAILED_PRECONDITION|invalid argument|bad request/i;

/*
  Read the provider's retry delay out of the raw text. Gemini says it twice:
  "Please retry in 11h46m31.08s." in the message and "retryDelay": "42391s"
  in the RetryInfo detail. Short delays come as "45.2s" or "523.6ms".
*/
export function parseRetryDelayMs(rawText: string): number | undefined {
  const retryDelayMatch = /"?retryDelay"?\s*[:=]\s*"?(\d+(?:\.\d+)?)s"?/i.exec(rawText);
  if (retryDelayMatch?.[1] !== undefined) {
    return Math.round(Number(retryDelayMatch[1]) * MS_PER_SECOND);
  }
  const retryInMatch =
    /retry in\s+((?:\d+(?:\.\d+)?h)?(?:\d+(?:\.\d+)?m(?!s))?(?:\d+(?:\.\d+)?s)?(?:\d+(?:\.\d+)?ms)?)/i.exec(
      rawText,
    );
  const duration = retryInMatch?.[1];
  if (duration === undefined || duration.length === 0) {
    return undefined;
  }
  let totalMs = 0;
  for (const [, amount, unit] of duration.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/gi)) {
    const value = Number(amount);
    const unitMs: Record<string, number> = {
      h: MS_PER_HOUR,
      m: MS_PER_MINUTE,
      s: MS_PER_SECOND,
      ms: 1,
    };
    totalMs += value * (unitMs[(unit ?? "").toLowerCase()] ?? 0);
  }
  return totalMs > 0 ? Math.round(totalMs) : undefined;
}

/*
  "about a minute", "about 20 minutes", "about an hour", "about 12 hours".
  Minutes under an hour, rounded hours otherwise.
*/
export function formatApproximateDuration(durationMs: number): string {
  if (durationMs < MS_PER_HOUR) {
    const minutes = Math.max(1, Math.ceil(durationMs / MS_PER_MINUTE));
    if (minutes >= 60) {
      return "about an hour";
    }
    return minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
  }
  const hours = Math.max(1, Math.round(durationMs / MS_PER_HOUR));
  return hours === 1 ? "about an hour" : `about ${hours} hours`;
}

function getDailyLimitCopy(retryAfterMs: number | undefined): ChatErrorCopy {
  return {
    kind: "daily_limit",
    title: "Flock's AI has hit its daily limit.",
    detail:
      retryAfterMs === undefined
        ? "It resets within a day."
        : `It resets in ${formatApproximateDuration(retryAfterMs)}.`,
    canRetry: false,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  };
}

/*
  The JSON body the chat route sends with a non-2xx status (400 bad request,
  429 out of credits). The AI SDK's chat transport throws it as the Error's
  message, unparsed, so this is where it is read back.
*/
export interface ChatHttpErrorBody {
  error: string;
  message?: string;
  /*
    ISO time the allowance refills, sent with out_of_credits.
  */
  resetAt?: string;
}

export function parseChatHttpErrorBody(rawText: string): ChatHttpErrorBody | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }
  const { error, message, resetAt } = parsed as Record<string, unknown>;
  if (typeof error !== "string") {
    return undefined;
  }
  return {
    error,
    ...(typeof message === "string" && message.trim().length > 0 ? { message: message.trim() } : {}),
    ...(typeof resetAt === "string" ? { resetAt } : {}),
  };
}

const OUT_OF_CREDITS_FALLBACK_TITLE = "You've used today's AI allowance.";

/*
  Copy for a JSON error response, or undefined when the body carries nothing
  worth showing (no message), so the generic card stands.
*/
function getHttpErrorCopy({ body, nowMs }: { body: ChatHttpErrorBody; nowMs: number }): ChatErrorCopy | undefined {
  if (body.error === "out_of_credits") {
    const resetAtMs = body.resetAt === undefined ? Number.NaN : Date.parse(body.resetAt);
    const retryAfterMs = Number.isFinite(resetAtMs) && resetAtMs > nowMs ? resetAtMs - nowMs : undefined;
    return {
      kind: "out_of_credits",
      title: body.message ?? OUT_OF_CREDITS_FALLBACK_TITLE,
      /*
        Retrying cannot help until the allowance refills.
      */
      canRetry: false,
      ...(retryAfterMs === undefined
        ? { detail: "It refills soon." }
        : { detail: `It refills in ${formatApproximateDuration(retryAfterMs)}.`, retryAfterMs }),
    };
  }
  if (body.message === undefined) {
    return undefined;
  }
  return { kind: "server_message", title: body.message, canRetry: true };
}

export function getChatErrorCopy({ code, rawText, nowMs = Date.now() }: ChatErrorCopyInput): ChatErrorCopy {
  const httpBody = code === undefined ? parseChatHttpErrorBody(rawText) : undefined;
  const httpCopy = httpBody === undefined ? undefined : getHttpErrorCopy({ body: httpBody, nowMs });
  if (httpCopy !== undefined) {
    return httpCopy;
  }
  if (httpBody !== undefined) {
    return { kind: "unknown", title: "Something went wrong while responding.", canRetry: true };
  }
  if (code === "network_failed" || NETWORK_PATTERN.test(rawText)) {
    return {
      kind: "network_failed",
      title: "Can't reach Flock.",
      detail: "Check your connection, then try again.",
      canRetry: true,
    };
  }

  if (code === "provider_rate_limited" || RATE_LIMIT_PATTERN.test(rawText)) {
    const retryAfterMs = parseRetryDelayMs(rawText);
    const isDailyQuota =
      DAILY_QUOTA_PATTERN.test(rawText) || (retryAfterMs !== undefined && retryAfterMs >= MS_PER_HOUR);
    if (isDailyQuota) {
      return getDailyLimitCopy(retryAfterMs);
    }
    return {
      kind: "rate_limited",
      title: "Flock's AI is busy right now.",
      detail: "Try again in a minute.",
      canRetry: true,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    };
  }

  if (code === "provider_rejected" || REJECTED_PATTERN.test(rawText)) {
    return {
      kind: "provider_rejected",
      title: "Something in this chat tripped up the AI.",
      detail: "Try rephrasing or start a new chat.",
      canRetry: true,
    };
  }

  return {
    kind: "unknown",
    title: "Something went wrong while responding.",
    canRetry: true,
  };
}
