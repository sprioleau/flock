import { PostHog } from "posthog-node";

/*
  The server-side PostHog client, for exceptions thrown while rendering or in
  route handlers (src/instrumentation.ts `onRequestError`).

  `flushAt: 1` and `flushInterval: 0` because a serverless instance can be
  frozen as soon as the response is sent; an exception is rare enough that
  sending it immediately costs nothing.
*/
let client: PostHog | null | undefined;

export function readPostHogToken(): string | undefined {
  const token =
    process.env.POSTHOG_PROJECT_TOKEN ?? process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  return token !== undefined && token.length > 0 ? token : undefined;
}

export function readPostHogHost(): string {
  return process.env.POSTHOG_HOST ?? "https://us.i.posthog.com";
}

export function getPostHogServer(): PostHog | null {
  if (client !== undefined) {
    return client;
  }
  const token = readPostHogToken();
  client =
    token === undefined
      ? null
      : new PostHog(token, { host: readPostHogHost(), flushAt: 1, flushInterval: 0 });
  return client;
}

/*
  posthog-js keeps the browser's distinct id in a `ph_<token>_posthog` cookie.
  Reading it here attaches a server error to the same person and session as
  the replay that led to it. Falls back to null (an anonymous server event)
  when the cookie is missing or malformed.
*/
export function readBrowserPostHogIds(
  cookieHeader: string | null | undefined,
  token: string,
): { distinctId: string; sessionId: string | undefined } | null {
  if (cookieHeader === null || cookieHeader === undefined) {
    return null;
  }
  const name = `ph_${token}_posthog=`;
  const raw = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(name));
  if (raw === undefined) {
    return null;
  }
  try {
    const parsed = JSON.parse(decodeURIComponent(raw.slice(name.length))) as {
      distinct_id?: unknown;
      $sesid?: unknown;
    };
    if (typeof parsed.distinct_id !== "string" || parsed.distinct_id.length === 0) {
      return null;
    }
    const sessionId =
      Array.isArray(parsed.$sesid) && typeof parsed.$sesid[1] === "string"
        ? parsed.$sesid[1]
        : undefined;
    return { distinctId: parsed.distinct_id, sessionId };
  } catch {
    return null;
  }
}
