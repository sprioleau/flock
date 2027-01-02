import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MCP_SERVER_VERSION } from "@/lib/mcp/config";

const { resolveMcpCallerMock } = vi.hoisted(() => ({ resolveMcpCallerMock: vi.fn() }));

vi.mock("@/lib/mcp/caller", () => ({ resolveMcpCaller: resolveMcpCallerMock }));
vi.mock("@/lib/mcp/tools", () => ({
  McpToolError: class McpToolError extends Error {},
  createDrafts: vi.fn(),
  editDraft: vi.fn(),
  getDraftOutline: vi.fn(),
  previewDraft: vi.fn(),
  readWebPage: vi.fn(async () => "Page text"),
  scrapeBrand: vi.fn(),
  sendTestEmail: vi.fn(),
}));

import { POST, GET } from "./route";

function rpc(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost:3300/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: "Bearer test-token",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

async function readRpcResult(response: Response): Promise<{ result?: Record<string, unknown>; error?: unknown }> {
  const text = await response.text();
  if ((response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const data = text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => JSON.parse(line.slice(5)))
      .find((message) => "result" in message || "error" in message);
    return data;
  }
  return JSON.parse(text);
}

const initialize = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
};

describe("/api/mcp", () => {
  beforeEach(() => {
    resolveMcpCallerMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not exist once the kill switch is thrown, and never looks at credentials", async () => {
    vi.stubEnv("FLOCK_MCP_ENABLED", "false");
    const post = await POST(rpc(initialize));
    const get = await GET(new Request("http://localhost:3300/api/mcp"));
    expect(post.status).toBe(404);
    expect(get.status).toBe(404);
    expect(resolveMcpCallerMock).not.toHaveBeenCalled();
  });

  it("answers a request with no token with a 401 that points MCP clients at the resource metadata", async () => {
    vi.stubEnv("FLOCK_MCP_ENABLED", "true");
    resolveMcpCallerMock.mockResolvedValue({ isOk: false, status: 401, message: "Sign in to use Flock." });
    const response = await POST(rpc(initialize, { authorization: "" }));
    expect(response.status).toBe(401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toMatch(/^Bearer /);
    expect(challenge).toContain(
      'resource_metadata="http://localhost:3300/.well-known/oauth-protected-resource/api/mcp"',
    );
    expect(challenge).toContain('scope="flock"');
    /*
      RFC 6750 §3.1: no error code when the request carried no credentials.
    */
    expect(challenge).not.toContain("error=");
  });

  it("marks a rejected token as invalid_token so the client signs in again", async () => {
    vi.stubEnv("FLOCK_MCP_ENABLED", "true");
    resolveMcpCallerMock.mockResolvedValue({
      isOk: false,
      status: 401,
      error: "invalid_token",
      message: "That access token is invalid or expired.",
    });
    const response = await POST(rpc(initialize, { authorization: "Bearer a.b.c" }));
    expect(response.status).toBe(401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="invalid_token"');
    expect(challenge).toContain("resource_metadata=");
  });

  it("answers a token without the flock scope with 403 insufficient_scope", async () => {
    vi.stubEnv("FLOCK_MCP_ENABLED", "true");
    resolveMcpCallerMock.mockResolvedValue({
      isOk: false,
      status: 403,
      error: "insufficient_scope",
      message: "This connection needs the flock scope.",
    });
    const response = await POST(rpc(initialize, { authorization: "Bearer a.b.c" }));
    expect(response.status).toBe(403);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="flock"');
  });

  it("serves the Flock tools to a signed-in caller over a 2025-era client handshake", async () => {
    vi.stubEnv("FLOCK_MCP_ENABLED", "true");
    resolveMcpCallerMock.mockResolvedValue({
      isOk: true,
      caller: { convex: {}, userId: "u1", email: "a@b.co", name: "A", isAnonymous: false, sessionId: "u1" },
    });
    const init = await readRpcResult(await POST(rpc(initialize)));
    expect(init.result?.serverInfo).toMatchObject({ name: "flock" });

    const listed = await readRpcResult(
      await POST(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-protocol-version": "2025-06-18" })),
    );
    const names = (listed.result?.tools as Array<{ name: string }>).map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "scrape_brand",
        "read_web_page",
        "create_email_drafts",
        "preview_email",
        "get_email_outline",
        "edit_email",
        "send_test_email",
        "list_section_templates",
        "get_edit_schema",
        "generate_images",
        "apply_image",
        "upload_image",
      ]),
    );
  });

  /*
    An open listen stream holds a serverless function until maxDuration. The
    lists only change with a deploy, so the stream must end by itself.
  */
  it("ends a subscriptions/listen stream instead of holding it open", async () => {
    resolveMcpCallerMock.mockResolvedValue({
      isOk: true,
      caller: { convex: {}, userId: "u1", email: "a@b.co", name: "A", isAnonymous: false, sessionId: "u1" },
    });
    const protocolVersion = "2026-07-28";
    const response = await POST(
      rpc(
        {
          jsonrpc: "2.0",
          id: 3,
          method: "subscriptions/listen",
          params: {
            notifications: { toolsListChanged: true, promptsListChanged: true },
            _meta: {
              "io.modelcontextprotocol/protocolVersion": protocolVersion,
              "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        },
        { "mcp-protocol-version": protocolVersion, "mcp-method": "subscriptions/listen" },
      ),
    );
    expect(response.status).toBe(200);
    const answer = await readRpcResult(response);
    expect(answer.result).toMatchObject({ resultType: "complete" });
  });

  it("is on without any configuration", async () => {
    vi.stubEnv("FLOCK_MCP_ENABLED", "");
    resolveMcpCallerMock.mockResolvedValue({ isOk: false, status: 401, message: "Sign in at /mcp/connect" });
    expect((await POST(rpc(initialize))).status).toBe(401);
  });

  /*
    The version contract (see MCP_SERVER_VERSION in lib/mcp/config.ts): the
    tool surface may only change together with the manifest, which records
    the version it belongs to. Regenerate it after bumping the version with
    UPDATE_MCP_MANIFEST=1 pnpm vitest run src/app/api/mcp/route.test.ts
  */
  it("reports a version whose tool surface matches the committed manifest", async () => {
    resolveMcpCallerMock.mockResolvedValue({
      isOk: true,
      caller: { convex: {}, userId: "u1", email: "a@b.co", name: "A", isAnonymous: false, sessionId: "u1" },
    });
    const init = await readRpcResult(await POST(rpc(initialize)));
    expect(init.result?.serverInfo).toMatchObject({ version: MCP_SERVER_VERSION });

    const listed = await readRpcResult(
      await POST(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-protocol-version": "2025-06-18" })),
    );
    const tools = Object.fromEntries(
      (listed.result?.tools as Array<{ name: string; inputSchema: unknown }>)
        .map((tool) => [tool.name, createHash("sha256").update(JSON.stringify(tool.inputSchema)).digest("hex").slice(0, 16)] as const)
        .sort(([left], [right]) => left.localeCompare(right)),
    );
    const manifestPath = join(__dirname, "mcp-tool-manifest.json");
    const current = { version: MCP_SERVER_VERSION, tools };
    if (process.env.UPDATE_MCP_MANIFEST === "1") {
      writeFileSync(manifestPath, `${JSON.stringify(current, null, 2)}\n`);
    }
    const committed = JSON.parse(readFileSync(manifestPath, "utf8")) as typeof current;
    expect(
      committed,
      "The MCP tool surface changed. Bump MCP_SERVER_VERSION, add a CHANGELOG.md entry, then regenerate the manifest.",
    ).toEqual(current);
  });
});
