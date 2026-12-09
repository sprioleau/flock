import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createPreviewToken, PREVIEW_LINK_TTL_MS, previewLinkStorage, verifyPreviewToken } from "./preview-link";
import { screenshotBlocks, withPreviewLinks } from "./tool-kit";
import type { DraftPreview } from "./tools";
import { respondPreviewEmail, respondPreviewPage } from "./preview-page";

const previousSecret = process.env.FLOCK_PREVIEW_LINK_SECRET;

beforeEach(() => {
  process.env.FLOCK_PREVIEW_LINK_SECRET = "test-secret-for-previews";
});
afterEach(() => {
  if (previousSecret === undefined) {
    delete process.env.FLOCK_PREVIEW_LINK_SECRET;
  } else {
    process.env.FLOCK_PREVIEW_LINK_SECRET = previousSecret;
  }
});

function flipLastChar(token: string): string {
  return token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
}

describe("preview tokens", () => {
  it("round trips the document and owner", () => {
    const token = createPreviewToken({ documentId: "doc1", userId: "user1" }) as string;
    const verified = verifyPreviewToken({ token, expectedUserId: "user1" });
    expect(verified).toMatchObject({ documentId: "doc1", userId: "user1" });
  });

  it("rejects a tampered payload, a tampered signature and a wrong owner", () => {
    const token = createPreviewToken({ documentId: "doc1", userId: "user1" }) as string;
    const [body, signature] = token.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ d: "doc2", u: "user1", e: Date.now() + 1e9 })).toString("base64url");
    expect(verifyPreviewToken({ token: `${forged}.${signature}` })).toBeNull();
    expect(verifyPreviewToken({ token: `${body}.${flipLastChar(signature)}` })).toBeNull();
    expect(verifyPreviewToken({ token, expectedUserId: "someone-else" })).toBeNull();
    expect(verifyPreviewToken({ token: "garbage" })).toBeNull();
  });

  it("rejects a token after 7 days", () => {
    const issuedAt = Date.now();
    const token = createPreviewToken({ documentId: "doc1", userId: "user1", now: () => issuedAt }) as string;
    expect(verifyPreviewToken({ token, now: () => issuedAt + PREVIEW_LINK_TTL_MS - 1000 })).not.toBeNull();
    expect(verifyPreviewToken({ token, now: () => issuedAt + PREVIEW_LINK_TTL_MS + 1000 })).toBeNull();
  });

  it("rejects a token signed under a different secret and makes none without a secret", () => {
    const token = createPreviewToken({ documentId: "doc1", userId: "user1" }) as string;
    process.env.FLOCK_PREVIEW_LINK_SECRET = "another-secret";
    expect(verifyPreviewToken({ token })).toBeNull();
    delete process.env.FLOCK_PREVIEW_LINK_SECRET;
    expect(createPreviewToken({ documentId: "doc1", userId: "user1" })).toBeNull();
  });
});

const preview: DraftPreview = {
  documentId: "doc1",
  name: "Spring launch",
  editorUrl: "https://flock.test/studio?doc=doc1",
  screenshot: { base64: "AAAA", mimeType: "image/jpeg", isTruncated: false } as DraftPreview["screenshot"],
};

describe("withPreviewLinks", () => {
  async function callTool(handler: () => Promise<unknown>) {
    let registered: ((...args: unknown[]) => Promise<unknown>) | undefined;
    const server = {
      registerTool: (...registration: [string, unknown, (...args: unknown[]) => Promise<unknown>]) => {
        registered = registration[2];
      },
    };
    withPreviewLinks(server as never, { origin: "https://flock.test", userId: "user1" });
    server.registerTool("t", {}, handler as never);
    return (await registered!()) as { content: { type: string; text?: string }[]; structuredContent?: Record<string, unknown> };
  }

  it("adds previewUrl to structuredContent and a text line to a screenshot result", async () => {
    const result = await callTool(async () => ({ content: screenshotBlocks(preview) }));
    const url = result.structuredContent?.previewUrl as string;
    expect(url).toMatch(/^https:\/\/flock\.test\/p\/.+\..+$/);
    expect(result.content[0]?.text).toContain(`See it in your browser: ${url}`);
    const token = url.split("/p/")[1] as string;
    expect(verifyPreviewToken({ token, expectedUserId: "user1" })?.documentId).toBe("doc1");
  });

  it("leaves a result without a screenshot untouched", async () => {
    const result = await callTool(async () => ({ content: [{ type: "text", text: "hi" }], structuredContent: { summary: "hi" } }));
    expect(result.structuredContent).toEqual({ summary: "hi" });
  });

  it("lists every draft when a result shows several", async () => {
    const result = await callTool(async () => ({
      content: [preview, { ...preview, documentId: "doc2" }].flatMap(screenshotBlocks),
    }));
    expect(result.structuredContent?.previewUrls).toHaveLength(2);
  });

  it("outside a tool call adds no link", () => {
    expect(previewLinkStorage.getStore()).toBeUndefined();
    expect(JSON.stringify(screenshotBlocks(preview))).not.toContain("See it in your browser");
  });
});

describe("preview routes for bad tokens", () => {
  it("answer a plain not-found page that is not cached or indexed", async () => {
    for (const response of [
      await respondPreviewPage({ token: "bad.token", origin: "https://flock.test" }),
      await respondPreviewEmail({ token: "bad.token" }),
    ]) {
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("x-robots-tag")).toContain("noindex");
      expect(await response.text()).toContain("This preview link has expired. Ask Claude for a fresh one.");
    }
  });
});
