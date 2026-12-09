import { describe, expect, it } from "vitest";
import { buildAuthorizeResumeUrl, hasAuthorizeRequest, readAuthorizeSummary } from "./authorize-request";

const SIGNED_QUERY = new URLSearchParams({
  response_type: "code",
  client_id: "client-1",
  redirect_uri: "http://localhost:53682/callback",
  scope: "flock offline_access",
  state: "abc",
  code_challenge: "challenge",
  code_challenge_method: "S256",
  resource: "https://flockto.email/api/mcp",
  prompt: "login consent",
  exp: "1796816449",
  ba_iat: "1796815849208",
  sig: "signature",
});
SIGNED_QUERY.append("ba_param", "client_id");
SIGNED_QUERY.append("ba_param", "scope");

describe("buildAuthorizeResumeUrl", () => {
  it("restarts authorization with the client's own parameters and none of the signature", () => {
    const resumed = new URL(buildAuthorizeResumeUrl(SIGNED_QUERY), "https://flockto.email");
    expect(resumed.pathname).toBe("/api/auth/oauth2/authorize");
    for (const key of ["sig", "exp", "ba_iat", "ba_param"]) {
      expect(resumed.searchParams.has(key)).toBe(false);
    }
    expect(resumed.searchParams.get("code_challenge")).toBe("challenge");
    expect(resumed.searchParams.get("resource")).toBe("https://flockto.email/api/mcp");
    expect(resumed.searchParams.get("state")).toBe("abc");
  });

  it("drops prompt=login, which the person just satisfied, so sign-in cannot loop", () => {
    const resumed = new URL(buildAuthorizeResumeUrl(SIGNED_QUERY), "https://flockto.email");
    expect(resumed.searchParams.get("prompt")).toBe("consent");
  });
});

describe("readAuthorizeSummary", () => {
  it("shows the callback host so a look-alike app is visible", () => {
    expect(readAuthorizeSummary(SIGNED_QUERY)).toEqual({
      clientId: "client-1",
      redirectHost: "localhost:53682",
    });
  });

  it("only treats a query with a client and callback as an authorization request", () => {
    expect(hasAuthorizeRequest(SIGNED_QUERY)).toBe(true);
    expect(hasAuthorizeRequest({ client_id: "client-1" })).toBe(false);
  });
});
