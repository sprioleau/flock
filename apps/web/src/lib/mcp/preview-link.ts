import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

/*
  Signed, view-only preview links: https://<origin>/p/<token>.

  Terminal MCP clients cannot show the screenshot an email tool returns, so
  every result that carries a screenshot also carries one of these links.
  The token is a compact HMAC-signed payload (document id, owner user id,
  expiry) and nothing else: no database row, nothing to look up. The route
  verifies it, then renders the draft's CURRENT state, so the same link
  stays useful after edits.

  The signing key is derived from FLOCK_PREVIEW_LINK_SECRET, a random
  server-only value set on the web app, with a fixed label. With no secret
  set there is no safe key, so no link is made and results carry only the
  screenshot.
*/

export const PREVIEW_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PREVIEW_KEY_LABEL = "flock-mcp-preview-link-v1";
export const PREVIEW_LINK_LINE_PREFIX = "See it in your browser: ";

interface PreviewTokenPayload {
  d: string;
  u: string;
  e: number;
}

export interface VerifiedPreviewToken {
  documentId: string;
  userId: string;
  expiresAtMs: number;
}

function readSigningKey(): Buffer | null {
  const secret = process.env.FLOCK_PREVIEW_LINK_SECRET;
  if (secret === undefined || secret.length === 0) {
    return null;
  }
  return createHmac("sha256", secret).update(PREVIEW_KEY_LABEL).digest();
}

function sign(key: Buffer, body: string): string {
  return createHmac("sha256", key).update(body).digest("base64url");
}

export function createPreviewToken({
  documentId,
  userId,
  now = Date.now,
}: {
  documentId: string;
  userId: string;
  now?: () => number;
}): string | null {
  const key = readSigningKey();
  if (key === null) {
    return null;
  }
  const payload: PreviewTokenPayload = { d: documentId, u: userId, e: now() + PREVIEW_LINK_TTL_MS };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${sign(key, body)}`;
}

/*
  The payload of a genuine, unexpired token, or null. When expectedUserId is
  given the token must name that owner.
*/
export function verifyPreviewToken({
  token,
  expectedUserId,
  now = Date.now,
}: {
  token: string;
  expectedUserId?: string;
  now?: () => number;
}): VerifiedPreviewToken | null {
  const key = readSigningKey();
  const parts = token.split(".");
  if (key === null || parts.length !== 2) {
    return null;
  }
  const [body, signature] = parts as [string, string];
  const expected = Buffer.from(sign(key, body));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return null;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const candidate = payload as Partial<PreviewTokenPayload> | null;
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    typeof candidate.d !== "string" ||
    typeof candidate.u !== "string" ||
    typeof candidate.e !== "number" ||
    candidate.e <= now()
  ) {
    return null;
  }
  if (expectedUserId !== undefined && candidate.u !== expectedUserId) {
    return null;
  }
  return { documentId: candidate.d, userId: candidate.u, expiresAtMs: candidate.e };
}

export function buildPreviewUrl({
  origin,
  documentId,
  userId,
}: {
  origin: string;
  documentId: string;
  userId: string;
}): string | null {
  const token = createPreviewToken({ documentId, userId });
  return token === null ? null : `${origin}/p/${token}`;
}

/*
  Collects the links made while one tool call runs. screenshotBlocks adds
  each draft it shows; the wrapper in server.ts then copies them into
  structuredContent, so every area gets the link without passing origin or
  the caller around.
*/
export interface PreviewLinkCollector {
  origin: string;
  userId: string;
  links: { documentId: string; previewUrl: string }[];
}

export const previewLinkStorage = new AsyncLocalStorage<PreviewLinkCollector>();

/*
  The link for a draft shown in the current tool call, recorded for the
  result, or null outside a tool call or with no signing secret.
*/
export function recordPreviewLink(documentId: string): string | null {
  const collector = previewLinkStorage.getStore();
  if (collector === undefined) {
    return null;
  }
  const existing = collector.links.find((link) => link.documentId === documentId);
  if (existing !== undefined) {
    return existing.previewUrl;
  }
  const previewUrl = buildPreviewUrl({ origin: collector.origin, documentId, userId: collector.userId });
  if (previewUrl === null) {
    return null;
  }
  collector.links.push({ documentId, previewUrl });
  return previewUrl;
}
