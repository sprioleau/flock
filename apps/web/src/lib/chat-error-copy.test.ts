import { describe, expect, it } from "vitest";
import { formatApproximateDuration, getChatErrorCopy, parseRetryDelayMs } from "./chat-error-copy";

/*
  The production failure the owner saw, as Gemini's 429 message reads.
*/
const GEMINI_DAILY_QUOTA_MESSAGE =
  "You exceeded your current quota, please check your plan and billing details. " +
  "For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. " +
  "To monitor your current usage, head to: https://ai.dev/rate-limit. \n" +
  "* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, " +
  "limit: 500, model: gemini-3.5-flash-lite\n" +
  "description: Generate content requests per day limit exceeded on Free Tier\n" +
  "Please retry in 11h46m31.08s.";

/*
  A per-minute 429 with Gemini's RetryInfo body appended by the chat route.
*/
const GEMINI_PER_MINUTE_BODY =
  "You exceeded your current quota, please check your plan and billing details.\n\n" +
  JSON.stringify({
    error: {
      code: 429,
      message: "Quota exceeded for metric: generate_content_free_tier_requests",
      status: "RESOURCE_EXHAUSTED",
      details: [
        {
          "@type": "type.googleapis.com/google.rpc.QuotaFailure",
          violations: [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }],
        },
        { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "42s" },
      ],
    },
  });

describe("getChatErrorCopy", () => {
  it("words the owner's daily quota failure as a daily limit with the reset time and no retry", () => {
    const copy = getChatErrorCopy({ code: "provider_rate_limited", rawText: GEMINI_DAILY_QUOTA_MESSAGE });

    expect(copy.title).toBe("Flock's AI has hit its daily limit.");
    expect(copy.detail).toBe("It resets in about 12 hours.");
    expect(copy.canRetry).toBe(false);
    expect(copy.retryAfterMs).toBe((11 * 3600 + 46 * 60 + 31.08) * 1000);
  });

  it("treats a 429 with an hour-plus retry delay as the daily limit even without a per-day metric", () => {
    const copy = getChatErrorCopy({
      rawText: '429 RESOURCE_EXHAUSTED {"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"3700s"}',
    });

    expect(copy.title).toBe("Flock's AI has hit its daily limit.");
    expect(copy.detail).toBe("It resets in about an hour.");
    expect(copy.canRetry).toBe(false);
  });

  it("says the daily limit resets within a day when the provider gave no delay", () => {
    const copy = getChatErrorCopy({
      rawText: "RESOURCE_EXHAUSTED: Quota exceeded for quota metric 'GenerateRequestsPerDayPerProjectPerModel'",
    });

    expect(copy.title).toBe("Flock's AI has hit its daily limit.");
    expect(copy.detail).toBe("It resets within a day.");
    expect(copy.canRetry).toBe(false);
  });

  it("words a short per-minute rate limit as busy and keeps retry", () => {
    const copy = getChatErrorCopy({ code: "provider_rate_limited", rawText: GEMINI_PER_MINUTE_BODY });

    expect(copy.title).toBe("Flock's AI is busy right now.");
    expect(copy.detail).toBe("Try again in a minute.");
    expect(copy.canRetry).toBe(true);
    expect(copy.retryAfterMs).toBe(42_000);
  });

  it("words a 429 with no delay at all as busy", () => {
    const copy = getChatErrorCopy({ rawText: "Too Many Requests" });

    expect(copy.title).toBe("Flock's AI is busy right now.");
    expect(copy.canRetry).toBe(true);
  });

  it("words a provider rejection as something in the chat tripping up the AI", () => {
    const copy = getChatErrorCopy({
      code: "provider_rejected",
      rawText:
        "* GenerateContentRequest.contents[4].parts: contents.parts must not be empty.\n\n" +
        '{"error":{"code":400,"message":"Request contains an invalid argument.","status":"INVALID_ARGUMENT"}}',
    });

    expect(copy).toEqual({
      kind: "provider_rejected",
      title: "Something in this chat tripped up the AI.",
      detail: "Try rephrasing or start a new chat.",
      canRetry: true,
    });
  });

  it("recognises an INVALID_ARGUMENT body even without the route's code", () => {
    const copy = getChatErrorCopy({
      rawText: '{"error":{"code":400,"message":"Request contains an invalid argument.","status":"INVALID_ARGUMENT"}}',
    });

    expect(copy.kind).toBe("provider_rejected");
  });

  it.each(["Failed to fetch", "TypeError: fetch failed", "NetworkError when attempting to fetch resource.", "Load failed"])(
    "words the browser network failure %j as can't reach Flock",
    (rawText) => {
      const copy = getChatErrorCopy({ rawText });

      expect(copy.title).toBe("Can't reach Flock.");
      expect(copy.detail).toBe("Check your connection, then try again.");
      expect(copy.canRetry).toBe(true);
    },
  );

  it("falls back to a generic sentence for anything else, including a provider 500", () => {
    const copy = getChatErrorCopy({ code: "stream_error", rawText: "An internal error has occurred. Please retry." });

    expect(copy).toEqual({
      kind: "unknown",
      title: "Something went wrong while responding.",
      canRetry: true,
    });
  });
});

describe("parseRetryDelayMs", () => {
  it("reads Gemini's compound 'retry in' duration", () => {
    expect(parseRetryDelayMs("Please retry in 1h2m3s.")).toBe(3_723_000);
  });

  it("reads milliseconds without mistaking them for minutes", () => {
    expect(parseRetryDelayMs("Please retry in 523.6ms.")).toBe(524);
  });

  it("is undefined when the text names no delay", () => {
    expect(parseRetryDelayMs("You exceeded your current quota")).toBeUndefined();
  });
});

describe("formatApproximateDuration", () => {
  it.each([
    [20_000, "about a minute"],
    [20 * 60_000, "about 20 minutes"],
    [59 * 60_000 + 30_000, "about an hour"],
    [80 * 60_000, "about an hour"],
    [11 * 3_600_000 + 46 * 60_000, "about 12 hours"],
  ])("rounds %i ms to %j", (durationMs, expected) => {
    expect(formatApproximateDuration(durationMs)).toBe(expected);
  });
});

/*
  What the AI SDK's chat transport throws for a non-2xx response: an Error
  whose message is the raw response body.
*/
const OUT_OF_CREDITS_BODY = JSON.stringify({
  error: "out_of_credits",
  message: "You've used today's AI allowance.",
});

describe("getChatErrorCopy for a JSON error response from the chat route", () => {
  const nowMs = Date.UTC(2026, 11, 9, 12, 0, 0);

  it("shows the out-of-credits message from the server and offers no retry", () => {
    const copy = getChatErrorCopy({ rawText: OUT_OF_CREDITS_BODY, nowMs });

    expect(copy.kind).toBe("out_of_credits");
    expect(copy.title).toBe(
      "You've used today's AI allowance.",
    );
    expect(copy.detail).toBe("It refills soon.");
    expect(copy.canRetry).toBe(false);
  });

  it("adds when the allowance refills when the server sends a reset time", () => {
    const resetAt = new Date(nowMs + 3 * 3_600_000).toISOString();
    const copy = getChatErrorCopy({
      rawText: JSON.stringify({ ...JSON.parse(OUT_OF_CREDITS_BODY), resetAt }),
      nowMs,
    });

    expect(copy.detail).toBe("It refills in about 3 hours.");
    expect(copy.retryAfterMs).toBe(3 * 3_600_000);
    expect(copy.canRetry).toBe(false);
  });

  it("ignores a reset time that is unreadable or already past", () => {
    for (const resetAt of ["soon", new Date(nowMs - 60_000).toISOString(), 42]) {
      const copy = getChatErrorCopy({
        rawText: JSON.stringify({ ...JSON.parse(OUT_OF_CREDITS_BODY), resetAt }),
        nowMs,
      });
      expect(copy.detail).toBe("It refills soon.");
    }
  });

  it("falls back to its own out-of-credits wording when the server sends no message", () => {
    const copy = getChatErrorCopy({ rawText: JSON.stringify({ error: "out_of_credits" }), nowMs });

    expect(copy.title).toBe("You've used today's AI allowance.");
    expect(copy.canRetry).toBe(false);
  });

  it("shows any other server message and keeps retry", () => {
    const copy = getChatErrorCopy({
      rawText: JSON.stringify({
        error: "invalid_request",
        message: "Flock couldn't read that request. Reload the page, then try again.",
        issues: [{ code: "too_small", message: "Array must contain at least 1 element(s)", path: "messages" }],
      }),
      nowMs,
    });

    expect(copy.kind).toBe("server_message");
    expect(copy.title).toBe("Flock couldn't read that request. Reload the page, then try again.");
    expect(copy.canRetry).toBe(true);
  });

  it("falls back to the generic card for a JSON error without a message, or a non-JSON body", () => {
    const withoutMessage = getChatErrorCopy({
      rawText: JSON.stringify({ error: "invalid_json", issues: [] }),
      nowMs,
    });
    const htmlBody = getChatErrorCopy({ rawText: "<html><body>504 Gateway Timeout</body></html>", nowMs });
    const blankMessage = getChatErrorCopy({ rawText: JSON.stringify({ error: "x", message: "  " }), nowMs });

    for (const copy of [withoutMessage, htmlBody, blankMessage]) {
      expect(copy.title).toBe("Something went wrong while responding.");
      expect(copy.canRetry).toBe(true);
    }
  });
});
