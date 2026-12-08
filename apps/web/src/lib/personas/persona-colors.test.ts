import { describe, expect, it } from "vitest";
import { BUILT_IN_PERSONAS } from "@convex/personas";
import { getContrastWithWhite, PERSONA_COLOR_PALETTE } from "./persona-colors";

describe("agent colors", () => {
  it("measures contrast the WCAG way", () => {
    expect(getContrastWithWhite("#000000")).toBeCloseTo(21, 0);
    expect(getContrastWithWhite("#ffffff")).toBeCloseTo(1, 5);
  });

  it.each([...PERSONA_COLOR_PALETTE])("swatch %s keeps white label text readable", (color) => {
    expect(getContrastWithWhite(color)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(BUILT_IN_PERSONAS.map((persona) => [persona.name, persona.color]))(
    "built-in %s (%s) keeps white label text readable",
    (_name, color) => {
      expect(getContrastWithWhite(color)).toBeGreaterThanOrEqual(4.5);
    },
  );
});
