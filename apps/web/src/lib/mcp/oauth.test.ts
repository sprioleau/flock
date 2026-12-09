import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildBearerChallenge, buildProtectedResourceMetadata, isJwtShaped, verifyMcpAccessToken } from "./oauth";
import { createTestSigner, type TestSigner } from "./test-support/rsa-jwt";

const ORIGIN = "https://flockto.email";

let signer: TestSigner;
let foreignSigner: TestSigner;
let jwksCounter = 0;

beforeAll(async () => {
  signer = await createTestSigner("flock-key");
  foreignSigner = await createTestSigner("flock-key");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/*
  A fresh JWKS URL per call, served by a stubbed fetch, so Better Auth's
  per-URL key cache never carries one test's keys into another.
*/
function serveJwks(): string {
  jwksCounter += 1;
  const jwksUrl = `https://keys.test/${jwksCounter}/jwks`;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === jwksUrl) {
        return Response.json(signer.jwks);
      }
      return new Response("not found", { status: 404 });
    }),
  );
  return jwksUrl;
}

function claims(overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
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

describe("verifyMcpAccessToken", () => {
  it("accepts a token Flock issued for this resource and reports who it is for", async () => {
    const token = await signer.sign(claims());
    const result = await verifyMcpAccessToken(token, { origin: ORIGIN, jwksUrl: serveJwks() });
    expect(result).toEqual({
      isOk: true,
      userId: "user-1",
      clientId: "client-1",
      scopes: ["flock", "offline_access"],
    });
  });

  it("refuses a token bound to a different resource (audience)", async () => {
    const token = await signer.sign(claims({ aud: "https://other.example/api/mcp" }));
    const result = await verifyMcpAccessToken(token, { origin: ORIGIN, jwksUrl: serveJwks() });
    expect(result).toMatchObject({ isOk: false, error: "invalid_token" });
  });

  it("refuses a token minted for a different origin even when everything else matches", async () => {
    const token = await signer.sign(
      claims({ iss: "https://preview.flockto.email/api/auth", aud: "https://preview.flockto.email/api/mcp" }),
    );
    const result = await verifyMcpAccessToken(token, { origin: ORIGIN, jwksUrl: serveJwks() });
    expect(result).toMatchObject({ isOk: false, error: "invalid_token" });
  });

  it("refuses an expired token", async () => {
    const now = Math.floor(Date.now() / 1000);
    const token = await signer.sign(claims({ iat: now - 7200, exp: now - 3600 }));
    const result = await verifyMcpAccessToken(token, { origin: ORIGIN, jwksUrl: serveJwks() });
    expect(result).toMatchObject({ isOk: false, error: "invalid_token" });
  });

  it("refuses a token signed by any key but Flock's, even with Flock's key id", async () => {
    const token = await foreignSigner.sign(claims());
    const result = await verifyMcpAccessToken(token, { origin: ORIGIN, jwksUrl: serveJwks() });
    expect(result).toMatchObject({ isOk: false, error: "invalid_token" });
  });

  it("refuses an ID token or other JWT that is not an access token", async () => {
    const token = await signer.sign(claims(), { typ: "JWT" });
    const result = await verifyMcpAccessToken(token, { origin: ORIGIN, jwksUrl: serveJwks() });
    expect(result).toMatchObject({ isOk: false, error: "invalid_token" });
  });

  it("answers insufficient_scope for a valid token without the flock scope", async () => {
    const token = await signer.sign(claims({ scope: "openid profile" }));
    const result = await verifyMcpAccessToken(token, { origin: ORIGIN, jwksUrl: serveJwks() });
    expect(result).toMatchObject({ isOk: false, error: "insufficient_scope" });
  });
});

describe("isJwtShaped", () => {
  it("tells an OAuth access token from a pasted Flock session token", async () => {
    expect(isJwtShaped(await signer.sign(claims()))).toBe(true);
    expect(isJwtShaped("Xk3nQ8vT2pLm9sR4wY7zA1bC5dE6fG0h")).toBe(false);
    expect(isJwtShaped("Xk3nQ8vT2pLm9sR4wY7zA1bC5dE6fG0h.c2lnbmF0dXJl")).toBe(false);
  });
});

describe("discovery", () => {
  it("names this origin's /api/mcp as the resource and /api/auth as its authorization server", () => {
    expect(buildProtectedResourceMetadata(ORIGIN)).toMatchObject({
      resource: "https://flockto.email/api/mcp",
      authorization_servers: ["https://flockto.email/api/auth"],
      scopes_supported: ["flock"],
    });
  });

  it("keeps quotes out of the challenge so the header always parses", () => {
    const challenge = buildBearerChallenge({
      origin: ORIGIN,
      error: "invalid_token",
      description: 'Token "x" expired',
    });
    expect(challenge).toContain('error_description="Token x expired"');
  });
});
