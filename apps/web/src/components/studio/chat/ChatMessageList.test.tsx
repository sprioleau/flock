import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { serializeChatError, type FlockChatMessage } from "@/lib/chat-contract";
import { ChatMessageList } from "./ChatMessageList";

function assistantMessage(text: string, createdAtMs = 1): FlockChatMessage {
  return {
    id: "assistant-1",
    role: "assistant",
    metadata: { createdAtMs },
    parts: [{ type: "text", text }],
  } as FlockChatMessage;
}

describe("ChatMessageList assistant prose", () => {
  it("renders Markdown emphasis, lists, and line breaks instead of raw markers", () => {
    const markup = renderToStaticMarkup(
      <ChatMessageList
        messages={[assistantMessage("**Bold**\n\n- First item\n- Second item\n\nLine one  \nLine two") ]}
        error={undefined}
        isAwaitingResponse={false}
        isTurnInProgress={false}
        onApprovalResponse={vi.fn()}
      />,
    );

    expect(markup).toContain("<strong>Bold</strong>");
    expect(markup).toContain("<li>First item</li>");
    expect(markup).toContain("<li>Second item</li>");
    expect(markup).toMatch(/Line one<br\/>\s*Line two/);
    expect(markup).not.toContain("**Bold**");
  });

  it("keeps a completed brand-kit artifact between older and newer messages", () => {
    const markup = renderToStaticMarkup(
      <ChatMessageList
        messages={[
          assistantMessage("The PostHog scrape is starting", 100),
          { ...assistantMessage("Show me the Resend brand kit", 300), id: "assistant-2" },
        ]}
        error={undefined}
        isAwaitingResponse={false}
        isTurnInProgress={false}
        onApprovalResponse={vi.fn()}
        brandKitArtifact={<div data-testid="brand-kit-artifact">PostHog brand kit</div>}
        brandKitArtifactCreatedAtMs={200}
      />,
    );

    expect(markup.indexOf("The PostHog scrape is starting")).toBeLessThan(
      markup.indexOf('data-testid="brand-kit-artifact"'),
    );
    expect(markup.indexOf('data-testid="brand-kit-artifact"')).toBeLessThan(
      markup.indexOf("Show me the Resend brand kit"),
    );
  });
});

const GEMINI_DAILY_QUOTA_MESSAGE =
  "You exceeded your current quota, please check your plan and billing details. " +
  "* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, " +
  "limit: 500, model: gemini-3.5-flash-lite\n" +
  "description: Generate content requests per day limit exceeded on Free Tier\n" +
  "Please retry in 11h46m31.08s.";

function renderWithError(error: Error, isRetryAvailable = true): string {
  return renderToStaticMarkup(
    <ChatMessageList
      messages={[]}
      error={error}
      isAwaitingResponse={false}
      isTurnInProgress={false}
      isRetryAvailable={isRetryAvailable}
      onRetry={vi.fn()}
      onApprovalResponse={vi.fn()}
    />,
  );
}

describe("ChatMessageList error card", () => {
  it("shows the daily-limit copy, hides the raw quota dump and offers no retry", () => {
    const markup = renderWithError(
      new Error(
        serializeChatError({
          kind: "flock-chat-error",
          failureKind: "terminal",
          errors: [{ code: "provider_rate_limited", message: GEMINI_DAILY_QUOTA_MESSAGE }],
        }),
      ),
    );

    expect(markup).toContain("Flock&#x27;s AI has hit its daily limit.");
    expect(markup).toContain("It resets in about 12 hours.");
    expect(markup).not.toContain("You exceeded your current quota");
    expect(markup).not.toContain("generativelanguage.googleapis.com");
    expect(markup).not.toContain("Details");
    expect(markup).not.toContain("wait a moment");
    expect(markup).not.toMatch(/>Retry</);
    expect(markup).toContain("Copy error details");
  });

  it("shows the server's out-of-credits message from a 429 and offers no retry", () => {
    const markup = renderWithError(
      new Error(
        JSON.stringify({
          error: "out_of_credits",
          message: "You've used today's AI allowance.",
        }),
      ),
    );

    expect(markup).toContain("You&#x27;ve used today&#x27;s AI allowance.");
    expect(markup).not.toContain("Something went wrong while responding.");
    expect(markup).not.toMatch(/>Retry</);
    expect(markup).toContain("Copy error details");
  });

  it("keeps Retry for a short rate limit", () => {
    const markup = renderWithError(new Error("429 Too Many Requests"));

    expect(markup).toContain("Flock&#x27;s AI is busy right now.");
    expect(markup).toMatch(/>Retry</);
  });

  it("shows curated route messages as they are, without a copy action", () => {
    const markup = renderWithError(
      new Error(
        serializeChatError({
          kind: "flock-chat-error",
          failureKind: "terminal",
          errors: [{ code: "turn_budget_exhausted", message: "You have used today's free turns." }],
        }),
      ),
    );

    expect(markup).toContain("You have used today&#x27;s free turns.");
    expect(markup).not.toContain("Copy error details");
  });
});
