import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { describeMagicLinkError, SAVE_WORK_EMPTY_EMAIL } from "@/lib/auth/magic-link-copy";
import type { MagicLinkRequestState } from "@/lib/auth/use-flock-auth";
import { MagicLinkFormView } from "./MagicLinkForm";

function renderForm(request: MagicLinkRequestState, resendInSeconds = 0): string {
  return renderToStaticMarkup(
    <MagicLinkFormView
      idPrefix="test"
      title="Save your work"
      description="We email you a link, no password."
      email="ada@example.com"
      request={request}
      resendInSeconds={resendInSeconds}
      onEmailChange={vi.fn()}
      onSubmit={vi.fn()}
      onUseDifferentEmail={vi.fn()}
      onResend={vi.fn()}
    />,
  );
}

describe("MagicLinkForm", () => {
  it("keeps the error live region mounted before anything has gone wrong", () => {
    const idle = renderForm({ status: "idle" });
    const failed = renderForm({ status: "failed", message: SAVE_WORK_EMPTY_EMAIL });
    expect(idle).toContain('id="test-email-error"');
    expect(failed).toContain(`>${SAVE_WORK_EMPTY_EMAIL}<`);
    expect(failed).toContain('aria-invalid="true"');
  });

  it("names the address and offers another email and a timed resend once sent", () => {
    const markup = renderForm({ status: "sent", email: "ada@example.com" }, 24);
    expect(markup).toContain("<strong");
    expect(markup).toContain("ada@example.com</strong>");
    expect(markup).toContain(">Use a different email<");
    expect(markup).toMatch(/disabled=""[^>]*>Resend in 24s</);
    expect(renderForm({ status: "sent", email: "ada@example.com" }, 0)).toMatch(/>Resend</);
  });

  it("locks the field and says it is sending", () => {
    const markup = renderForm({ status: "sending" });
    expect(markup).toContain(">Sending…<");
    expect(markup).toMatch(/<input[^>]*disabled=""/);
  });
});

describe("describeMagicLinkError", () => {
  it("never passes Better Auth's own wording through", () => {
    const raw = "Too many requests. Please try again later.";
    const rateLimited = describeMagicLinkError({ status: 429, message: raw });
    expect(rateLimited).not.toBe(raw);
    expect(rateLimited).toMatch(/wait a minute/i);
    expect(describeMagicLinkError({ status: 400, code: "VALIDATION_ERROR", message: "[body.email] Invalid" })).toMatch(
      /email doesn't look right/,
    );
    expect(describeMagicLinkError({ status: 500, message: "INTERNAL_SERVER_ERROR" })).not.toContain(
      "INTERNAL",
    );
  });
});
