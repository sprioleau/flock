import { beforeAll, describe, expect, it, vi } from "vitest";
import { exchangeMcpAccessToken, type McpExchangeDeps } from "@convex/authMcp";
import { createTestSigner, type TestSigner } from "./test-support/rsa-jwt";

/*
  The Convex-side bridge (convex/authMcp.ts) is the authority on whether an
  MCP access token becomes a Convex token, so each refusal here is a way a
  token that looks valid must still not reach Flock's data.
*/

const ORIGIN = "https://flockto.email";
const NOW_MS = Date.now();

let signer: TestSigner;

beforeAll(async () => {
  signer = await createTestSigner("flock-key");
});

function claims(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(NOW_MS / 1000);
  return {
    iss: `${ORIGIN}/api/auth`,
    aud: `${ORIGIN}/api/mcp`,
    sub: "user-1",
    sid: "session-1",
    azp: "client-1",
    scope: "flock offline_access",
    iat: now,
    exp: now + 3600,
    ...overrides,
  };
}

function deps(overrides: Partial<McpExchangeDeps> = {}): McpExchangeDeps {
  return {
    mcpOrigins: [ORIGIN],
    readJwks: async () => signer.jwks,
    findSession: async () => ({ userId: "user-1", token: "session-token-1", expiresAt: NOW_MS + 60_000 }),
    findUser: async () => ({ isAnonymous: false }),
    hasConsent: async () => true,
    mintConvexToken: vi.fn(async (sessionToken: string) => `convex-for-${sessionToken}`),
    nowMs: () => NOW_MS,
    ...overrides,
  };
}

describe("exchangeMcpAccessToken", () => {
  it("mints a Convex token for the session that approved the app", async () => {
    const mintConvexToken = vi.fn(async (sessionToken: string) => `convex-for-${sessionToken}`);
    const result = await exchangeMcpAccessToken(await signer.sign(claims()), deps({ mintConvexToken }));
    expect(result).toEqual({
      isOk: true,
      token: "convex-for-session-token-1",
      userId: "user-1",
      scopes: ["flock", "offline_access"],
    });
    expect(mintConvexToken).toHaveBeenCalledWith("session-token-1");
  });

  it("refuses once the person has signed out (the approving session is gone)", async () => {
    const mintConvexToken = vi.fn();
    const result = await exchangeMcpAccessToken(
      await signer.sign(claims()),
      deps({ findSession: async () => null, mintConvexToken }),
    );
    expect(result).toMatchObject({ isOk: false, status: 401 });
    expect(mintConvexToken).not.toHaveBeenCalled();
  });

  it("refuses when the session has expired", async () => {
    const result = await exchangeMcpAccessToken(
      await signer.sign(claims()),
      deps({ findSession: async () => ({ userId: "user-1", token: "t", expiresAt: NOW_MS - 1 }) }),
    );
    expect(result).toMatchObject({ isOk: false, status: 401 });
  });

  it("refuses a token whose session belongs to someone else", async () => {
    const result = await exchangeMcpAccessToken(
      await signer.sign(claims()),
      deps({ findSession: async () => ({ userId: "user-2", token: "t", expiresAt: NOW_MS + 60_000 }) }),
    );
    expect(result).toMatchObject({ isOk: false, status: 401 });
  });

  it("refuses a guest account", async () => {
    const result = await exchangeMcpAccessToken(
      await signer.sign(claims()),
      deps({ findUser: async () => ({ isAnonymous: true }) }),
    );
    expect(result).toMatchObject({ isOk: false, status: 401 });
  });

  it("refuses an app the person disconnected, with tokens it already holds", async () => {
    const hasConsent = vi.fn(async () => false);
    const result = await exchangeMcpAccessToken(await signer.sign(claims()), deps({ hasConsent }));
    expect(result).toMatchObject({ isOk: false, status: 401 });
    expect(hasConsent).toHaveBeenCalledWith({ userId: "user-1", clientId: "client-1" });
  });

  it("refuses a token for an origin that is not one of Flock's resources", async () => {
    const result = await exchangeMcpAccessToken(
      await signer.sign(claims({ iss: "https://evil.example/api/auth", aud: "https://evil.example/api/mcp" })),
      deps(),
    );
    expect(result).toMatchObject({ isOk: false, status: 401 });
  });

  it("refuses a token audience-bound elsewhere even from Flock's own issuer", async () => {
    const result = await exchangeMcpAccessToken(
      await signer.sign(claims({ aud: "https://flockto.email/api/other" })),
      deps(),
    );
    expect(result).toMatchObject({ isOk: false, status: 401 });
  });

  it("answers 403 insufficient_scope for a token without the flock scope", async () => {
    const result = await exchangeMcpAccessToken(await signer.sign(claims({ scope: "openid" })), deps());
    expect(result).toMatchObject({ isOk: false, status: 403, error: "insufficient_scope" });
  });

  it("refuses a token signed with another key", async () => {
    const other = await createTestSigner("flock-key");
    const result = await exchangeMcpAccessToken(await other.sign(claims()), deps());
    expect(result).toMatchObject({ isOk: false, status: 401 });
  });
});
