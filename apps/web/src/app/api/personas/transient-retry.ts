import { unwrapThrown } from "@/lib/observability/log";

/*
  One short retry when Gemini is briefly overloaded.

  WHY. The persona call runs with maxRetries: 0 on purpose: the SDK's own
  retries treat a 429 as retryable, and three calls against a spent quota
  is exactly the wrong move. But that also gave up on the provider's
  TRANSIENT failures. PostHog, 10 Dec 2026: a personas.review generation
  failed in 0.7s with HTTP 500 "This model is currently experiencing high
  demand. Spikes in demand are usually temporary. Please try again later."
  and the person's Try again two minutes later went through. The same error
  hit brandKit.extract that morning. Nothing about the email or the quota
  was wrong; the model was busy for a moment.

  So: retry ONLY those (5xx from the provider, or its overload wording), at
  most twice, with a short jittered backoff, and never once the run has
  already spent most of its time budget. A 429, a bad request or a schema
  failure is never retried here.
*/

/*
  Backoff before each retry (jittered up to +50%).
*/
export const TRANSIENT_RETRY_DELAYS_MS: readonly number[] = [1_200, 3_000];

/*
  No retry starts once this much of the run has gone (the per-attempt
  timeout is 45s; a retry after a slow failure would keep the agent
  "thinking" for over a minute).
*/
export const TRANSIENT_RETRY_DEADLINE_MS = 15_000;

const OVERLOAD_PATTERN = /high demand|overloaded|\bUNAVAILABLE\b|try again later|temporarily/i;

function readStatusCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const status = (error as { statusCode?: unknown }).statusCode;
  return typeof status === "number" ? status : undefined;
}

function readMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "object" && error !== null && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return typeof error === "string" ? error : "";
}

/*
  True for a provider failure that is worth one more try in a moment: a
  5xx (not 501), or the provider saying it is overloaded. Never a 429.
*/
export function isTransientProviderError(thrown: unknown): boolean {
  const error = unwrapThrown(thrown);
  const statusCode = readStatusCode(error);
  if (statusCode === 429 || statusCode === 501) {
    return false;
  }
  if (statusCode !== undefined && statusCode >= 500 && statusCode < 600) {
    return true;
  }
  if (statusCode !== undefined) {
    return false;
  }
  return OVERLOAD_PATTERN.test(readMessage(error));
}

/*
  Run `attempt`, retrying transient provider failures per the rules above.
  `onRetry` lets the caller log each retry. Clock, sleep and jitter are
  injectable for tests.
*/
export async function withTransientRetry<T>({
  attempt,
  onRetry,
  delaysMs = TRANSIENT_RETRY_DELAYS_MS,
  deadlineMs = TRANSIENT_RETRY_DEADLINE_MS,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  random = Math.random,
}: {
  attempt: (attemptIndex: number) => Promise<T>;
  onRetry?: (input: { attemptIndex: number; delayMs: number; error: unknown }) => void;
  delaysMs?: readonly number[];
  deadlineMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
}): Promise<T> {
  const startedAtMs = now();
  for (let attemptIndex = 0; ; attemptIndex++) {
    try {
      return await attempt(attemptIndex);
    } catch (error) {
      const baseDelayMs = delaysMs[attemptIndex];
      const isOutOfTime = now() - startedAtMs >= deadlineMs;
      if (baseDelayMs === undefined || isOutOfTime || !isTransientProviderError(error)) {
        throw error;
      }
      const delayMs = Math.round(baseDelayMs * (1 + random() * 0.5));
      onRetry?.({ attemptIndex, delayMs, error });
      await sleep(delayMs);
    }
  }
}
