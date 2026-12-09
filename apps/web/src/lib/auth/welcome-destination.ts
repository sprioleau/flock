import { MCP_CONSENT_PAGE, MCP_LOGIN_PAGE } from "@convex/authMcpConfig";
import { AUTH_CALLBACK_PATH, DASHBOARD_PATH, LOGIN_PATH, STUDIO_PATH } from "./config";

/*
  Where a verified magic link lands.

  By default the dashboard (see app/api/auth/welcome/route.ts for why). The
  exceptions: a link requested from "Claim this canvas" takes the person
  back to their draft, and a link requested while connecting Claude takes
  them back to the MCP sign-in or consent page, which resumes the OAuth
  request it carries.

  `next` comes from a URL anyone can craft, so it is only honoured when it is
  a same-origin studio or MCP sign-in path. Anything else (an absolute URL, a
  protocol-relative `//host`, a backslash trick, another route) is ignored
  rather than followed: this must never become an open redirect.
*/
export function resolveWelcomeDestination(args: {
  isVerified: boolean;
  next: string | null;
}): string {
  if (!args.isVerified) {
    return LOGIN_PATH;
  }
  if (args.next !== null && (isSafeStudioPath(args.next) || isSafeMcpSignInPath(args.next))) {
    return args.next;
  }
  return DASHBOARD_PATH;
}

export function isSafeStudioPath(path: string): boolean {
  if (path.includes("\\")) {
    return false;
  }
  return path === STUDIO_PATH || path.startsWith(`${STUDIO_PATH}?`);
}

/*
  The MCP sign-in and consent pages, with whatever query they carry. The
  query is the signed OAuth request; those pages and Better Auth validate
  it, so this only has to keep the destination on this origin.
*/
export function isSafeMcpSignInPath(path: string): boolean {
  if (path.includes("\\")) {
    return false;
  }
  return [MCP_LOGIN_PAGE, MCP_CONSENT_PAGE].some(
    (page) => path === page || path.startsWith(`${page}?`),
  );
}

/*
  The query parameter that carries the return path through the magic link.

  WHY NOT A PLAIN `?next=/studio?doc=…`: Better Auth's magic-link verify
  endpoint runs `decodeURIComponent` over the callbackURL it reads from the
  link, on top of the decoding the URL parser already did. A plain `next`
  therefore arrives at the origin check as
  `/api/auth/welcome?next=/studio?doc=…`, with a second raw `?`, and the
  relative-path rule rejects it with "Invalid callbackURL". Sending the link
  worked because that check sees the string before the extra decode, so the
  failure only ever showed up after the email was opened.

  base64url uses only `A-Z a-z 0-9 - _`, which survives any number of decodes
  and passes the relative-path rule, so the round trip is stable.
*/
export const WELCOME_RETURN_PARAM = "return";

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    return null;
  }
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/*
  The callbackURL handed to `signIn.magicLink`. With no return path it is the
  bare welcome route; with one, the path rides along base64url-encoded.
*/
export function buildWelcomeCallbackURL(returnTo?: string): string {
  if (returnTo === undefined || returnTo.length === 0) {
    return AUTH_CALLBACK_PATH;
  }
  return `${AUTH_CALLBACK_PATH}?${WELCOME_RETURN_PARAM}=${toBase64Url(returnTo)}`;
}

/*
  Reads the return path back off the welcome route's URL. Links sent before
  the encoding change carried a plain `next`, which is still honoured so a
  link that does verify is never sent somewhere worse. The result is only a
  candidate: resolveWelcomeDestination still decides whether it is safe.
*/
export function readWelcomeReturnPath(searchParams: URLSearchParams): string | null {
  const encoded = searchParams.get(WELCOME_RETURN_PARAM);
  if (encoded !== null) {
    return fromBase64Url(encoded);
  }
  return searchParams.get("next");
}
