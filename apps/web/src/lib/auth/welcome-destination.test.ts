import { describe, expect, it } from "vitest";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { magicLink } from "better-auth/plugins/magic-link";
import {
  buildWelcomeCallbackURL,
  readWelcomeReturnPath,
  resolveWelcomeDestination,
} from "./welcome-destination";

/*
  A claimed canvas must bring its owner back to the draft, and the `next`
  parameter must never turn the magic-link landing into an open redirect.
*/
describe("resolveWelcomeDestination", () => {
  it("returns a verified claimant to the draft they were editing", () => {
    expect(
      resolveWelcomeDestination({ isVerified: true, next: "/studio?doc=abc123" }),
    ).toBe("/studio?doc=abc123");
  });

  it("falls back to the dashboard when no draft was named", () => {
    expect(resolveWelcomeDestination({ isVerified: true, next: null })).toBe("/emails");
  });

  it("sends a failed link to the sign-in page, ignoring any draft", () => {
    expect(
      resolveWelcomeDestination({ isVerified: false, next: "/studio?doc=abc123" }),
    ).toBe("/login");
  });

  it.each([
    "https://evil.example/studio",
    "//evil.example/studio",
    "/\\evil.example",
    "/studio\\@evil.example",
    "/dashboard?x=1",
    "/studiox",
  ])("refuses %s as a destination", (next) => {
    expect(resolveWelcomeDestination({ isVerified: true, next })).toBe("/emails");
  });
});

/*
  The magic-link round trip, run through a real Better Auth instance with the
  same plugin and base URL as production. Better Auth checks the callbackURL
  twice: when the link is requested, and again when it is opened, after its
  verify endpoint has run `decodeURIComponent` over the value. A plain
  `?next=/studio?doc=…` passed the first check and failed the second with
  "Invalid callbackURL".
*/
describe("magic-link callbackURL", () => {
  const SITE = "https://flockto.email";

  async function openMagicLink(callbackURL: string): Promise<Response> {
    let sentUrl = "";
    const auth = betterAuth({
      baseURL: SITE,
      secret: "test-secret-test-secret-test-secret",
      database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
      /*
        Better Auth skips its callbackURL check whenever it detects a test
        runner. Turn it back on so this instance validates like production.
      */
      advanced: { disableOriginCheck: false },
      plugins: [
        magicLink({
          sendMagicLink: async ({ url }) => {
            sentUrl = url;
          },
        }),
      ],
    });
    const send = await auth.handler(
      new Request(`${SITE}/api/auth/sign-in/magic-link`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: SITE },
        body: JSON.stringify({ email: "claim@example.com", callbackURL }),
      }),
    );
    expect(send.status).toBe(200);
    expect(sentUrl).not.toBe("");
    return auth.handler(new Request(sentUrl));
  }

  it("fails the way production did with a plain next (the bug)", async () => {
    const legacy = `/api/auth/welcome?${new URLSearchParams({ next: "/studio?doc=k57abc" })}`;
    const opened = await openMagicLink(legacy);
    expect(opened.status).toBe(403);
    expect(await opened.text()).toContain("Invalid callbackURL");
  });

  it.each(["/studio?doc=k57abc123", "/studio?doc=k57abc&tab=layers", "/studio"])(
    "opens the link and lands back on %s",
    async (returnTo) => {
      const opened = await openMagicLink(buildWelcomeCallbackURL(returnTo));
      expect(opened.status).toBe(302);
      const location = new URL(opened.headers.get("location") ?? "", SITE);
      expect(location.pathname).toBe("/api/auth/welcome");
      expect(
        resolveWelcomeDestination({
          isVerified: true,
          next: readWelcomeReturnPath(location.searchParams),
        }),
      ).toBe(returnTo);
    },
  );

  it("uses the bare welcome route when there is nowhere to return to", () => {
    expect(buildWelcomeCallbackURL()).toBe("/api/auth/welcome");
  });

  it("still honours a legacy plain next", () => {
    expect(readWelcomeReturnPath(new URLSearchParams({ next: "/studio?doc=a" }))).toBe(
      "/studio?doc=a",
    );
  });

  it("ignores a return value that is not base64url", () => {
    expect(readWelcomeReturnPath(new URLSearchParams({ return: "/studio?doc=a" }))).toBeNull();
  });
});
