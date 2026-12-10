import { describe, expect, it, vi } from "vitest";
import { describePersonaRunFailure, PROVIDER_OVERLOADED_MESSAGE } from "./run-failure";
import { isTransientProviderError, withTransientRetry } from "./transient-retry";

/*
  The failure seen in PostHog on 10 Dec 2026 (personas.review, 0.7s):
  AI_APICallError, HTTP 500, "This model is currently experiencing high
  demand. Spikes in demand are usually temporary. Please try again later."
*/
function highDemandError(): Error {
  return Object.assign(
    new Error(
      "This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.",
    ),
    { name: "AI_APICallError", statusCode: 500 },
  );
}

function apiError(statusCode: number, message = "nope"): Error {
  return Object.assign(new Error(message), { name: "AI_APICallError", statusCode });
}

describe("isTransientProviderError", () => {
  it("retries the provider's overload and its 5xx answers", () => {
    expect(isTransientProviderError(highDemandError())).toBe(true);
    expect(isTransientProviderError(apiError(503))).toBe(true);
    expect(isTransientProviderError(apiError(502))).toBe(true);
    expect(isTransientProviderError({ error: apiError(504) })).toBe(true);
    expect(isTransientProviderError(new Error("The model is overloaded"))).toBe(true);
  });

  it("never retries a rate limit, a bad request, a timeout or a schema failure", () => {
    expect(isTransientProviderError(apiError(429, "RESOURCE_EXHAUSTED"))).toBe(false);
    expect(isTransientProviderError(apiError(400, "Request contains an invalid argument."))).toBe(false);
    expect(isTransientProviderError(apiError(501))).toBe(false);
    expect(isTransientProviderError(Object.assign(new Error("timed out"), { name: "TimeoutError" }))).toBe(false);
    expect(
      isTransientProviderError(Object.assign(new Error("No object generated"), { name: "AI_NoObjectGeneratedError" })),
    ).toBe(false);
  });
});

describe("withTransientRetry", () => {
  const noSleep = vi.fn(async () => {});

  it("recovers from a brief overload with one jittered retry", async () => {
    const attempt = vi
      .fn<(index: number) => Promise<string>>()
      .mockRejectedValueOnce(highDemandError())
      .mockResolvedValueOnce("findings");
    const onRetry = vi.fn();
    const result = await withTransientRetry({ attempt, onRetry, sleep: noSleep, random: () => 0.5 });
    expect(result).toBe("findings");
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ attemptIndex: 0, delayMs: 1_500 }));
  });

  it("gives up after two retries and rethrows the provider's error", async () => {
    const attempt = vi.fn(async () => {
      throw highDemandError();
    });
    await expect(withTransientRetry({ attempt, sleep: noSleep })).rejects.toThrow("high demand");
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it("does not retry a rate limit (one call per spent quota, as before)", async () => {
    const attempt = vi.fn(async () => {
      throw apiError(429);
    });
    await expect(withTransientRetry({ attempt, sleep: noSleep })).rejects.toThrow();
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it("does not start a retry once the run has used its time budget", async () => {
    let clock = 0;
    const attempt = vi.fn(async () => {
      clock += 20_000;
      throw highDemandError();
    });
    await expect(withTransientRetry({ attempt, sleep: noSleep, now: () => clock })).rejects.toThrow();
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});

describe("describePersonaRunFailure for an overloaded provider", () => {
  it("says the model is overloaded instead of 'Something went wrong'", () => {
    expect(
      describePersonaRunFailure({ kind: "error", errorCode: "provider_rejected", isProviderOverloaded: true }),
    ).toEqual({ reason: "busy", message: PROVIDER_OVERLOADED_MESSAGE });
    expect(describePersonaRunFailure({ kind: "error", errorCode: "provider_rejected" }).message).toBe(
      "Something went wrong during the check.",
    );
  });
});
