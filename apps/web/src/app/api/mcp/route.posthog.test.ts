import { afterEach, describe, expect, it, vi } from "vitest";

/*
  PostHog MCP analytics on the real route: with a project token set, a tool
  call reaches PostHog as `$mcp_tool_call` under the caller's Flock user id,
  and is flushed before the request is done.
*/

const { resolveMcpCallerMock, captureMock, flushMock, order } = vi.hoisted(() => {
  const order: string[] = [];
  return {
    order,
    resolveMcpCallerMock: vi.fn(),
    captureMock: vi.fn((message: { event: string }) => {
      order.push(message.event);
    }),
    flushMock: vi.fn(async () => {
      order.push("flush");
    }),
  };
});

vi.mock("server-only", () => ({}));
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
vi.mock("posthog-node", async (importOriginal) => {
  const actual = await importOriginal<typeof import("posthog-node")>();
  class FakePostHog extends actual.PostHog {
    capture(message: Parameters<InstanceType<typeof actual.PostHog>["capture"]>[0]): void {
      captureMock(message);
    }
    async flush(): Promise<void> {
      await flushMock();
    }
  }
  return { ...actual, PostHog: FakePostHog };
});

function rpc(body: unknown): Request {
  return new Request("http://localhost:3300/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: "Bearer test-token",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify(body),
  });
}

describe("/api/mcp PostHog MCP analytics", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sends each tool call as $mcp_tool_call under the caller's user id", async () => {
    vi.stubEnv("FLOCK_MCP_ENABLED", "true");
    vi.stubEnv("POSTHOG_PROJECT_TOKEN", "phc_test");
    vi.stubEnv("POSTHOG_HOST", "https://us.i.posthog.com");
    resolveMcpCallerMock.mockResolvedValue({
      isOk: true,
      caller: { convex: {}, userId: "u1", email: "a@b.co", name: "A", isAnonymous: false, sessionId: "u1" },
    });
    const { POST } = await import("./route");

    const response = await POST(
      rpc({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "read_web_page", arguments: { url: "https://example.com" } },
      }),
    );
    await response.text();

    await vi.waitFor(() => {
      const events = captureMock.mock.calls.map(([message]) => message);
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            event: "$mcp_tool_call",
            distinctId: "u1",
            properties: expect.objectContaining({ $mcp_tool_name: "read_web_page" }),
          }),
        ]),
      );
    });
    /*
      A tool call's response can stream, and the event is captured only once
      the handler finishes, so the flush has to come after it, not when the
      handler first returns.
    */
    await vi.waitFor(() => {
      expect(order.lastIndexOf("flush")).toBeGreaterThan(order.indexOf("$mcp_tool_call"));
    });
    expect(flushMock).toHaveBeenCalled();
  });
});
