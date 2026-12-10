import { describe, expect, it, vi } from "vitest";

const confirmBrandAsset = vi.hoisted(() => vi.fn());
vi.mock("@/lib/brand-asset-confirm", () => ({ confirmBrandAsset }));

import { rehostBrandAssetOnce } from "./useAutoSaveBrandAssets";

describe("rehostBrandAssetOnce — the automatic rehost that replaced Confirm & save", () => {
  it("asks the route once per kit, kind and address, and shares the outcome", async () => {
    confirmBrandAsset.mockResolvedValue({ isOk: true, url: "https://storage.test/logo" });
    const args = { sessionId: "s1", kitId: "kit_1", kind: "logo" as const, url: "https://acme.test/logo.svg" };
    const [first, second] = await Promise.all([rehostBrandAssetOnce(args), rehostBrandAssetOnce(args)]);
    expect(first).toEqual({ isOk: true, url: "https://storage.test/logo" });
    expect(second).toBe(first);
    expect(confirmBrandAsset).toHaveBeenCalledTimes(1);
    /*
      Only the kind travels: the route re-reads the address from the kit row.
    */
    expect(confirmBrandAsset).toHaveBeenCalledWith({ sessionId: "s1", kind: "logo" });
  });

  it("asks again for a new address (a replaced logo)", async () => {
    confirmBrandAsset.mockClear();
    confirmBrandAsset.mockResolvedValue({ isOk: true, url: "https://storage.test/logo2" });
    await rehostBrandAssetOnce({ sessionId: "s1", kitId: "kit_1", kind: "logo", url: "https://acme.test/new.svg" });
    await rehostBrandAssetOnce({ sessionId: "s1", kitId: "kit_1", kind: "socialCard", url: "https://acme.test/new.svg" });
    expect(confirmBrandAsset).toHaveBeenCalledTimes(2);
  });
});
