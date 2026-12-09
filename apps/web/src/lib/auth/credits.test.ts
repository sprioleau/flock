import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchAuthMutation } = vi.hoisted(() => ({ fetchAuthMutation: vi.fn() }));

vi.mock("./auth-server", () => ({ fetchAuthMutation }));

import { chargeCreditForRequest } from "./credits";

const RESETS_AT_MS = Date.UTC(2026, 11, 10, 0, 0, 0);

function createRequest(): Request {
  return new Request("https://flock.test/api/chat", { method: "POST" });
}

describe("chargeCreditForRequest", () => {
  beforeEach(() => {
    fetchAuthMutation.mockReset();
  });

  it("refuses with plain copy (no em-dash) and says when the allowance refills", async () => {
    fetchAuthMutation.mockResolvedValue({
      isAllowed: false,
      balance: { limit: 20, spent: 20, remaining: 0, resetsAtMs: RESETS_AT_MS, isClaimedTier: false },
    });

    const charge = await chargeCreditForRequest({ request: createRequest() });

    expect(charge.isAllowed).toBe(false);
    expect(charge.message).toBe(
      "You've used today's AI allowance.",
    );
    expect(charge.message).not.toContain("—");
    expect(charge.resetsAtMs).toBe(RESETS_AT_MS);
  });

  it("reports no reset time when no allowance bucket applies", async () => {
    fetchAuthMutation.mockResolvedValue({ isAllowed: true, balance: null });

    const charge = await chargeCreditForRequest({ request: createRequest() });

    expect(charge.isAllowed).toBe(true);
    expect(charge.resetsAtMs).toBeUndefined();
  });
});
