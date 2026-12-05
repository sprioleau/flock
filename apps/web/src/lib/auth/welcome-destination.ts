import { DASHBOARD_PATH, LOGIN_PATH, STUDIO_PATH } from "./config";

/*
  Where a verified magic link lands.

  By default the dashboard (see app/api/auth/welcome/route.ts for why). The
  exception is a link requested from "Claim this canvas": that person was
  in the middle of a draft, so the link takes them back to it.

  `next` comes from a URL anyone can craft, so it is only honoured when it is
  a same-origin studio path. Anything else (an absolute URL, a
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
  if (args.next !== null && isSafeStudioPath(args.next)) {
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
