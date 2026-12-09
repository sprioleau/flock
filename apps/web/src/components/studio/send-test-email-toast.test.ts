import { beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("@/components/ui/toast", () => ({ toast }));

const { announceTestSendResult } = await import("./send-test-email-toast");

describe("announceTestSendResult", () => {
  beforeEach(() => {
    toast.success.mockClear();
    toast.error.mockClear();
  });

  it("confirms a send with a success toast naming the inbox", () => {
    announceTestSendResult({ isSent: true, recipients: ["pat@example.com"] });
    expect(toast.success).toHaveBeenCalledWith("Test email sent", { description: "Sent to pat@example.com." });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("raises an error toast when the send itself fails", () => {
    announceTestSendResult({ isSent: false, kind: "send_failed", message: "Resend rejected the message." });
    expect(toast.error).toHaveBeenCalledWith("Test email not sent", { description: "Resend rejected the message." });
  });

  it("leaves a bad address to the inline field error", () => {
    announceTestSendResult({ isSent: false, kind: "invalid_recipient", message: "Check the address." });
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
