import { describe, expect, it, vi } from "vitest";
import { buildBrandKitReadyToastOptions } from "./brand-kit-ready-toast";

describe("buildBrandKitReadyToastOptions", () => {
  it("offers Apply in the toast and opens the apply prompt only when pressed", () => {
    const onApply = vi.fn();
    const options = buildBrandKitReadyToastOptions({ onApply });
    expect(onApply).not.toHaveBeenCalled();
    expect(options.action?.label).toBe("Apply");
    options.action?.onClick();
    expect(onApply).toHaveBeenCalledOnce();
  });
});
