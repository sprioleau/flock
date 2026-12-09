import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

  it("does not exist while the flag is off, and never looks at credentials", async () => {
    vi.stubEnv("FLOCK_MCP_ENABLED", "");
    const post = await POST(rpc(initialize));
    const get = await GET(new Request("http://localhost:3300/api/mcp"));
    expect(post.status).toBe(404);
    expect(get.status).toBe(404);
    expect(resolveMcpCallerMock).not.toHaveBeenCalled();
  });

  it("refuses a caller without a valid Flock session with 401 and a bearer challenge", async () => {
    vi.stubEnv("FLOCK_MCP_ENABLED", "true");
    resolveMcpCallerMock.mockResolvedValue({ isOk: false, status: 401, message: "Sign in at /mcp/connect" });
    const response = await POST(rpc(initialize, { authorization: "" }));
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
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
});
