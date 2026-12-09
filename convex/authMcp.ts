import { mcp } from "@better-auth/mcp";
import { verifyBearerToken } from "better-auth/oauth2";
import { jwt, type Jwk } from "better-auth/plugins/jwt";
import {
  AUTH_ISSUER_PATH,
  FLOCK_MCP_SCOPE,
  MCP_ACCESS_TOKEN_TYPE,
  MCP_CONSENT_PAGE,
  MCP_LOGIN_PAGE,
  MCP_RESOURCE_PATH,
  MCP_SIGNING_ALGORITHM,
} from "./authMcpConfig";

/*
  SIGN-IN FOR MCP CLIENTS: Flock as an OAuth 2.1 authorization server.

  Claude (Desktop custom connectors, Claude.ai, Claude Code) connects to
  https://flockto.email/api/mcp by URL alone. The first call answers 401 with
  a pointer to the protected resource metadata, the client discovers this
  authorization server from it, registers itself (RFC 7591 dynamic client
  registration), sends the person through /api/auth/oauth2/authorize with
  PKCE and `resource=https://flockto.email/api/mcp`, and exchanges the code
  for an access token bound to that resource.

  Better Auth's maintained `mcp()` plugin is the provider: it is
  `oauthProvider()` with the MCP resource wired in. Nothing here hand-rolls
  OAuth. What this file adds is policy (scopes, lifetimes, which origins are
  resources) and the one bridge Flock needs: turning a verified access token
  into the short-lived Convex token that lets Convex enforce the person's
  ownership on every query (`exchangeMcpAccessToken` below).

  SECURITY DECISIONS, each one deliberate:

  - Audience. Access tokens are RFC 9068 JWTs whose `aud` is the MCP
    resource URL. The MCP route and the exchange both refuse any other
    audience, and Convex itself never accepts these tokens (its auth config
    trusts only Convex-audience tokens), so an MCP token cannot be replayed
    against Convex directly and Convex tokens never leave the server.
  - Session-bound. Every access token carries the browser session that
    approved it (`sid`). The exchange checks that session is still live, so
    signing out of Flock cuts Claude off on its next call, not at expiry.
  - Revocable. Disconnecting an app on /mcp/connect deletes its consent, and
    the exchange refuses any token whose app has no consent, so that too
    takes effect on the next call.
  - Claimed accounts only. A guest (anonymous) session cannot approve a
    client: the consent hook in convex/auth.ts refuses it and the exchange
    refuses it again. Guest accounts are deleted when they are claimed, which
    would silently orphan the connection.
  - One scope, `flock`. Every tool acts as the person over their own emails,
    brands and images; splitting read from write would be a promise the tool
    surface does not keep yet.
  - Lifetimes. Access tokens 1 hour, refresh tokens 30 days and rotated (the
    same 30 days as a Flock session), codes 10 minutes. PKCE S256 required.
*/

const SIGNING_ALGORITHM = MCP_SIGNING_ALGORITHM;

const ACCESS_TOKEN_SECONDS = 60 * 60;
const REFRESH_TOKEN_SECONDS = 60 * 60 * 24 * 30;

/*
  Local development fallback: Better Auth resolves its base URL from the
  browser-facing origin (convex/auth.ts), so each worktree's dev server port
  is its own issuer and resource. Exact origins, because the Convex
  component only honours a forwarded origin it trusts exactly.
*/
const LOCAL_DEV_PORTS = [
  ...Array.from({ length: 10 }, (_, index) => 3000 + index),
  ...Array.from({ length: 10 }, (_, index) => 3300 + index),
];

export function listLocalDevOrigins(): string[] {
  return LOCAL_DEV_PORTS.map((port) => `http://localhost:${port}`);
}

/*
  Every origin that serves the MCP endpoint, canonical first. Production is
  exactly the site origin: Vercel previews are not resources, so a token
  minted for one could never be used against another.
*/
export function listMcpOrigins({
  siteUrl,
  isLocalDevFallback,
}: {
  siteUrl: string;
  isLocalDevFallback: boolean;
}): string[] {
  const siteOrigin = new URL(siteUrl).origin;
  if (!isLocalDevFallback) {
    return [siteOrigin];
  }
  return [siteOrigin, ...listLocalDevOrigins().filter((origin) => origin !== siteOrigin)];
}

/*
  The Convex adapter hands dates back as numbers; the jwt plugin compares
  them as Dates. The Convex plugin wraps its own copy the same way.
*/
type StoredJwk = Omit<Jwk, "createdAt" | "expiresAt" | "alg" | "crv"> & {
  createdAt: Date | number;
  expiresAt?: Date | number | null;
  alg?: Jwk["alg"] | null;
  crv?: Jwk["crv"] | null;
};

function toJwk(key: StoredJwk): Jwk {
  return {
    ...key,
    createdAt: new Date(key.createdAt),
    expiresAt: key.expiresAt === undefined || key.expiresAt === null ? undefined : new Date(key.expiresAt),
    alg: key.alg ?? undefined,
    crv: key.crv ?? undefined,
  };
}

/*
  The Better Auth plugins that make Flock an MCP authorization server.
*/
export function createMcpAuthPlugins({ mcpOrigins }: { mcpOrigins: string[] }) {
  const [canonicalOrigin, ...otherOrigins] = mcpOrigins;
  if (canonicalOrigin === undefined) {
    throw new Error("No MCP origin configured.");
  }
  const otherResources = otherOrigins.map((origin) => `${origin}${MCP_RESOURCE_PATH}`);
  return [
    jwt({
      /*
        Only the OAuth provider signs with this plugin. Its own browser JWT
        header and /token route stay off, so no browser session JWT is ever
        signed with the access-token key.
      */
      disableSettingJwtHeader: true,
      jwks: { keyPairConfig: { alg: SIGNING_ALGORITHM, modulusLength: 2048 } },
      adapter: {
        getJwks: async (ctx) => {
          const keys = (await ctx.context.adapter.findMany({
            model: "jwks",
            sortBy: { field: "createdAt", direction: "desc" },
          })) as StoredJwk[];
          return keys
            .filter((key) => key.alg === undefined || key.alg === null || key.alg === SIGNING_ALGORITHM)
            .map(toJwk);
        },
        createJwk: async (webKey, ctx) => {
          const created = (await ctx.context.adapter.create({
            model: "jwks",
            data: { ...webKey, createdAt: new Date() },
          })) as StoredJwk;
          return toJwk(created);
        },
      },
    }),
    mcp({
      resource: `${canonicalOrigin}${MCP_RESOURCE_PATH}`,
      resources: otherResources,
      clientRegistrationDefaultResources: otherResources,
      loginPage: MCP_LOGIN_PAGE,
      consentPage: MCP_CONSENT_PAGE,
      scopes: ["openid", "profile", "email", "offline_access", FLOCK_MCP_SCOPE],
      /*
        Claude registers itself on first connect. Registration needs no
        account (the person signs in at authorize, not at register) and
        creates public clients only: PKCE is their proof, never a secret.
      */
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      clientRegistrationRequirePKCE: true,
      /*
        Claude Code and other local clients register a loopback callback
        (http://localhost:<port>/callback) without saying they are native
        apps. "infer" treats those as native, while a web client's redirect
        still has to be https.
      */
      clientRegistrationDefaultApplicationType: "infer",
      grantTypes: ["authorization_code", "refresh_token"],
      accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
      refreshTokenExpiresIn: REFRESH_TOKEN_SECONDS,
      /*
        Better Auth's rate-limit buckets are deployment-wide on Convex (see
        the long note in convex/auth.ts), so the plugin defaults would cap
        the whole product at 5 new connections and 20 token refreshes a
        minute. These are flood brakes sized for everyone at once.
      */
      rateLimit: {
        token: { window: 60, max: 600 },
        authorize: { window: 60, max: 300 },
        register: { window: 60, max: 60 },
        revoke: { window: 60, max: 120 },
        introspect: { window: 60, max: 300 },
        userinfo: { window: 60, max: 300 },
      },
    }),
  ] as const;
}

/*
  THE BRIDGE: a verified MCP access token in, a Convex token out.

  The MCP route (apps/web/src/lib/mcp/caller.ts) has already checked the
  token, but this endpoint is public, so it checks everything again and is
  the authority: signature against our own keys, issuer, audience, expiry,
  the `flock` scope, that the approving session is still live and that the
  account is claimed. Only then does it mint the same Convex token a
  browser gets, for that session, through the Convex plugin's own endpoint.
*/
export type McpExchangeDeps = {
  mcpOrigins: string[];
  readJwks: () => Promise<{ keys: Array<Record<string, unknown>> } | undefined>;
  findSession: (sessionId: string) => Promise<{ userId: string; token: string; expiresAt: number } | null>;
  findUser: (userId: string) => Promise<{ isAnonymous?: boolean | null } | null>;
  hasConsent: (args: { userId: string; clientId: string }) => Promise<boolean>;
  mintConvexToken: (sessionToken: string) => Promise<string | null>;
  nowMs: () => number;
};

export type McpExchangeResult =
  | { isOk: true; token: string; userId: string; scopes: string[] }
  | { isOk: false; status: 401 | 403; error: string; message: string };

function readUnverifiedIssuer(token: string): string | null {
  const payload = token.split(".")[1];
  if (payload === undefined) {
    return null;
  }
  try {
    const padded = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4))) as { iss?: unknown };
    return typeof json.iss === "string" ? json.iss : null;
  } catch {
    return null;
  }
}

function invalidToken(message: string): McpExchangeResult {
  return { isOk: false, status: 401, error: "invalid_token", message };
}

export async function exchangeMcpAccessToken(
  accessToken: string,
  deps: McpExchangeDeps,
): Promise<McpExchangeResult> {
  /*
    The issuer only picks WHICH of our own origins to verify against; the
    signature check below is what makes it trustworthy.
  */
  const claimedIssuer = readUnverifiedIssuer(accessToken);
  const origin = deps.mcpOrigins.find((candidate) => `${candidate}${AUTH_ISSUER_PATH}` === claimedIssuer);
  if (origin === undefined) {
    return invalidToken("That access token was not issued by Flock.");
  }
  let claims: Record<string, unknown>;
  try {
    claims = (await verifyBearerToken(accessToken, {
      verifyOptions: {
        issuer: `${origin}${AUTH_ISSUER_PATH}`,
        audience: `${origin}${MCP_RESOURCE_PATH}`,
        typ: MCP_ACCESS_TOKEN_TYPE,
        algorithms: [SIGNING_ALGORITHM],
        requiredClaims: ["sub", "sid", "azp", "exp"],
      },
      jwksFetch: deps.readJwks,
    })) as Record<string, unknown>;
  } catch {
    return invalidToken("That access token is invalid or expired.");
  }
  const scopes = typeof claims.scope === "string" ? claims.scope.split(" ").filter(Boolean) : [];
  if (!scopes.includes(FLOCK_MCP_SCOPE)) {
    return {
      isOk: false,
      status: 403,
      error: "insufficient_scope",
      message: `That access token is missing the "${FLOCK_MCP_SCOPE}" scope.`,
    };
  }
  const userId = claims.sub;
  const sessionId = claims.sid;
  const clientId = claims.azp;
  if (typeof userId !== "string" || typeof sessionId !== "string" || typeof clientId !== "string") {
    return invalidToken("That access token is invalid or expired.");
  }
  const session = await deps.findSession(sessionId);
  if (session === null || session.userId !== userId || session.expiresAt <= deps.nowMs()) {
    return invalidToken("The Flock sign-in behind this connection has ended. Connect Claude again.");
  }
  const user = await deps.findUser(userId);
  if (user === null || user.isAnonymous === true) {
    return invalidToken("Connect Claude with a Flock account that has an email.");
  }
  /*
    Disconnecting an app on /mcp/connect deletes its consent. Checking for
    it here makes that immediate: tokens already issued stop working on the
    next call instead of at expiry.
  */
  if (!(await deps.hasConsent({ userId, clientId }))) {
    return invalidToken("This app was disconnected from Flock. Connect it again to keep using it.");
  }
  const token = await deps.mintConvexToken(session.token);
  if (token === null) {
    return invalidToken("The Flock sign-in behind this connection has ended. Connect Claude again.");
  }
  return { isOk: true, token, userId, scopes };
}
