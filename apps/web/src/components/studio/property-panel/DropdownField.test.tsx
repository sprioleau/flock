import { describe, expect, it, vi } from "vitest";

vi.mock("./usePanelDispatch", () => ({ useEndCoalescing: () => vi.fn() }));

const { getDropdownOptionStyle } = await import("./fields");

/*
  The "serif border styles" bug: every DropdownField option was styled with
  font-family set to its own value, meant for font pickers. For a list like
  border styles that set `font-family: solid`, which names no font, so the
  browser fell back to its default serif. Only font lists preview the font.
*/
describe("DropdownField option style", () => {
  it("leaves non-font options in the UI font", () => {
    expect(getDropdownOptionStyle({ value: "solid", label: "Solid" }, false)).toBeUndefined();
    expect(getDropdownOptionStyle({ value: "no-repeat", label: "No repeat" }, false)).toBeUndefined();
  });

  it("previews a font stack in its own font", () => {
    expect(getDropdownOptionStyle({ value: "Georgia, serif", label: "Georgia" }, true)).toEqual({
      fontFamily: "Georgia, serif",
    });
  });
});
