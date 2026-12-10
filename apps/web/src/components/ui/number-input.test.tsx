import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  clampNumber,
  formatNumber,
  NumberInput,
  parseNumberDraft,
  resolveNumberDraft,
  stepNumber,
  transitionNumberInput,
  type NumberInputConfig,
} from "./number-input";

describe("stepNumber", () => {
  it("steps up and down by the step", () => {
    expect(stepNumber({ current: 10, direction: 1, step: 1 })).toBe(11);
    expect(stepNumber({ current: 10, direction: -1, step: 1 })).toBe(9);
  });

  it("moves ten steps with the large-step multiplier (Shift)", () => {
    expect(stepNumber({ current: 10, direction: 1, step: 1, multiplier: 10 })).toBe(20);
    expect(stepNumber({ current: 1.5, direction: -1, step: 0.05, multiplier: 10 })).toBe(1);
  });

  it("clamps to min and max", () => {
    expect(stepNumber({ current: 0, direction: -1, step: 1, min: 0 })).toBe(0);
    expect(stepNumber({ current: 95, direction: 1, step: 1, multiplier: 10, max: 96 })).toBe(96);
  });

  it("rounds to the step's precision, so decimal steps never drift", () => {
    let value = 1;
    for (let index = 0; index < 7; index += 1) {
      value = stepNumber({ current: value, direction: 1, step: 0.05 });
    }
    expect(value).toBe(1.35);
    expect(stepNumber({ current: 0.1, direction: 1, step: 0.2 })).toBe(0.3);
  });

  it("starts an empty field from its inherited value", () => {
    expect(stepNumber({ current: undefined, direction: 1, step: 1, fallbackValue: 24 })).toBe(25);
    expect(stepNumber({ current: undefined, direction: -1, step: 1, fallbackValue: 24 })).toBe(23);
  });

  it("starts an empty field with nothing inherited at the bottom of its range", () => {
    expect(stepNumber({ current: undefined, direction: 1, step: 1, min: 8, max: 96 })).toBe(8);
    expect(stepNumber({ current: undefined, direction: 1, step: 1 })).toBe(0);
    expect(stepNumber({ current: undefined, direction: 1, step: 1, min: -5 })).toBe(0);
  });
});

describe("draft parsing and commit resolution", () => {
  it("parses numbers and rejects partial text", () => {
    expect(parseNumberDraft(" 12 ")).toBe(12);
    expect(parseNumberDraft("-1.5")).toBe(-1.5);
    expect(parseNumberDraft(".5")).toBe(0.5);
    expect(parseNumberDraft("")).toBeNull();
    expect(parseNumberDraft("-")).toBeNaN();
    expect(parseNumberDraft("12px")).toBeNaN();
    expect(parseNumberDraft("1e3")).toBeNaN();
  });

  it("commits an emptied field as undefined only when it may be empty", () => {
    expect(resolveNumberDraft({ text: "", isClearable: true })).toBeUndefined();
    expect(resolveNumberDraft({ text: "  ", isClearable: false })).toBe("invalid");
  });

  it("leaves the value alone for text that is not a number", () => {
    expect(resolveNumberDraft({ text: "abc", isClearable: true })).toBe("invalid");
    expect(resolveNumberDraft({ text: "-", isClearable: true })).toBe("invalid");
  });

  it("clamps typed values into range", () => {
    expect(resolveNumberDraft({ text: "200", isClearable: false, min: 0, max: 96 })).toBe(96);
    expect(resolveNumberDraft({ text: "-4", isClearable: false, min: 0 })).toBe(0);
    expect(resolveNumberDraft({ text: "16", isClearable: false, min: 8, max: 96 })).toBe(16);
  });

  it("clamps and formats", () => {
    expect(clampNumber(5, { min: 8, max: 96 })).toBe(8);
    expect(clampNumber(500, { max: 96 })).toBe(96);
    expect(formatNumber(undefined)).toBe("");
    expect(formatNumber(1.25)).toBe("1.25");
  });
});

describe("NumberInput markup", () => {
  const render = (props: Partial<Parameters<typeof NumberInput>[0]> = {}) =>
    renderToStaticMarkup(
      <NumberInput value={16} onValueChange={() => {}} min={8} max={96} stepperLabel="font size" {...props} />,
    );

  it("is a spinbutton with its range and value", () => {
    const markup = render();
    expect(markup).toContain('role="spinbutton"');
    expect(markup).toContain('aria-valuenow="16"');
    expect(markup).toContain('aria-valuemin="8"');
    expect(markup).toContain('aria-valuemax="96"');
    expect(markup).toContain('value="16"');
    expect(markup).not.toContain('type="number"');
  });

  it("renders labelled up and down steppers outside the tab order", () => {
    const markup = render();
    expect(markup).toMatch(/<button[^>]*tabindex="-1"[^>]*aria-label="Increase font size"/);
    expect(markup).toMatch(/<button[^>]*tabindex="-1"[^>]*aria-label="Decrease font size"/);
  });

  it("centers the carets on whole pixels: 24px column with a 1px divider and 13px carets", () => {
    /*
      Button width = column - divider = 23px. (23 - 13) / 2 = 5px each side,
      and the halves (17px at h-9, 15px at h-8) leave 2px or 1px. A
      half-pixel remainder (19px button, 12px caret) snapped the caret right.
      Verified in Chromium at deviceScaleFactor 2 by measuring the caret's
      bounding box against its button's.
    */
    const markup = render();
    expect(markup).toMatch(/data-slot="number-input-steppers" class="[^"]*\bw-6\b[^"]*\bborder-l\b/);
    const carets = markup.match(/<svg[^>]*class="[^"]*lucide-chevron-(up|down)[^"]*"/g) ?? [];
    expect(carets).toHaveLength(2);
    for (const caret of carets) {
      expect(caret).toContain("size-[13px]");
    }
  });

  it("disables the stepper that would leave the range", () => {
    expect(render({ value: 96 })).toMatch(/<button[^>]*aria-label="Increase font size"[^>]*disabled=""/);
    expect(render({ value: 8 })).toMatch(/<button[^>]*aria-label="Decrease font size"[^>]*disabled=""/);
    expect(render({ value: 16 })).not.toMatch(/disabled=""/);
  });

  it("shows the placeholder when empty and the unit suffix", () => {
    const markup = render({ value: undefined, placeholder: "Auto", unit: "px" });
    expect(markup).toContain('value=""');
    expect(markup).toContain('placeholder="Auto"');
    expect(markup).toContain('data-slot="number-input-unit"');
    expect(markup).toContain(">px<");
  });
});

describe("transitionNumberInput", () => {
  const live: NumberInputConfig = { min: 0, max: 100, step: 1, isClearable: true, fallbackValue: 24, commitMode: "live" };
  const settled: NumberInputConfig = { ...live, commitMode: "settled" };

  describe("keyboard", () => {
    it("ArrowUp / ArrowDown step and commit at once, consuming the key", () => {
      const up = transitionNumberInput({ state: { draft: "10", value: 10 }, event: { type: "key", key: "ArrowUp", shiftKey: false }, config: live });
      expect(up).toEqual({ draft: "11", commit: { value: 11 }, isGestureEnd: false, isHandled: true });
      const down = transitionNumberInput({ state: { draft: "10", value: 10 }, event: { type: "key", key: "ArrowDown", shiftKey: false }, config: settled });
      expect(down.commit).toEqual({ value: 9 });
    });

    it("Shift moves ten steps", () => {
      const result = transitionNumberInput({ state: { draft: "10", value: 10 }, event: { type: "key", key: "ArrowUp", shiftKey: true }, config: live });
      expect(result.commit).toEqual({ value: 20 });
      const custom = transitionNumberInput({ state: { draft: "10", value: 10 }, event: { type: "key", key: "ArrowDown", shiftKey: true }, config: { ...live, largeStep: 5 } });
      expect(custom.commit).toEqual({ value: 5 });
    });

    it("steps from the typed draft, not the stale committed value", () => {
      const result = transitionNumberInput({ state: { draft: "40", value: 10 }, event: { type: "key", key: "ArrowUp", shiftKey: false }, config: settled });
      expect(result.commit).toEqual({ value: 41 });
    });

    it("stepping an empty field starts from the inherited value", () => {
      const result = transitionNumberInput({ state: { draft: "", value: undefined }, event: { type: "key", key: "ArrowUp", shiftKey: false }, config: live });
      expect(result).toMatchObject({ draft: "25", commit: { value: 25 } });
    });

    it("does not commit when the step is clamped to the current value", () => {
      const result = transitionNumberInput({ state: { draft: "100", value: 100 }, event: { type: "key", key: "ArrowUp", shiftKey: false }, config: live });
      expect(result.commit).toBeUndefined();
      expect(result.draft).toBe("100");
    });

    it("leaves other keys to the browser", () => {
      const result = transitionNumberInput({ state: { draft: "1", value: 1 }, event: { type: "key", key: "a", shiftKey: false }, config: live });
      expect(result).toEqual({ draft: "1", isGestureEnd: false, isHandled: false });
    });
  });

  describe("steppers", () => {
    it("commit at once in both modes", () => {
      expect(
        transitionNumberInput({ state: { draft: "5", value: 5 }, event: { type: "stepper", direction: 1, shiftKey: false }, config: settled }).commit,
      ).toEqual({ value: 6 });
      expect(
        transitionNumberInput({ state: { draft: "5", value: 5 }, event: { type: "stepper", direction: -1, shiftKey: true }, config: live }).commit,
      ).toEqual({ value: 0 });
    });
  });

  describe("live mode (the panel default)", () => {
    it("commits each valid keystroke, clamped, without ending the gesture", () => {
      const result = transitionNumberInput({ state: { draft: "1", value: 1 }, event: { type: "change", text: "150" }, config: live });
      expect(result).toEqual({ draft: "150", commit: { value: 100 }, isGestureEnd: false, isHandled: true });
    });

    it("skips text that is not a number yet", () => {
      const result = transitionNumberInput({ state: { draft: "", value: 3 }, event: { type: "change", text: "-" }, config: { ...live, min: -10 } });
      expect(result.commit).toBeUndefined();
      expect(result.draft).toBe("-");
    });

    it("clears to undefined (Auto) when emptied and clearable", () => {
      expect(transitionNumberInput({ state: { draft: "3", value: 3 }, event: { type: "change", text: "" }, config: live }).commit).toEqual({
        value: undefined,
      });
      expect(
        transitionNumberInput({ state: { draft: "3", value: 3 }, event: { type: "change", text: "" }, config: { ...live, isClearable: false } }).commit,
      ).toBeUndefined();
    });

    it("blur snaps the text back to the committed value and ends the gesture", () => {
      const result = transitionNumberInput({ state: { draft: "150", value: 100 }, event: { type: "blur" }, config: live });
      expect(result).toEqual({ draft: "100", isGestureEnd: true, isHandled: true });
    });
  });

  describe("settled mode", () => {
    it("typing only edits the draft", () => {
      const result = transitionNumberInput({ state: { draft: "1", value: 14 }, event: { type: "change", text: "18" }, config: settled });
      expect(result).toEqual({ draft: "18", isGestureEnd: false, isHandled: true });
    });

    it("Enter commits the draft, clamped, and ends the gesture", () => {
      const result = transitionNumberInput({ state: { draft: "180", value: 14 }, event: { type: "key", key: "Enter", shiftKey: false }, config: settled });
      expect(result).toEqual({ draft: "100", commit: { value: 100 }, isGestureEnd: true, isHandled: true });
    });

    it("blur commits the draft", () => {
      expect(transitionNumberInput({ state: { draft: "18", value: 14 }, event: { type: "blur" }, config: settled }).commit).toEqual({ value: 18 });
    });

    it("blur with an empty clearable draft clears; invalid text reverts", () => {
      expect(transitionNumberInput({ state: { draft: "", value: 14 }, event: { type: "blur" }, config: settled }).commit).toEqual({ value: undefined });
      const invalid = transitionNumberInput({ state: { draft: "abc", value: 14 }, event: { type: "blur" }, config: settled });
      expect(invalid.commit).toBeUndefined();
      expect(invalid.draft).toBe("14");
    });

    it("an unchanged draft commits nothing (no extra undo step)", () => {
      const result = transitionNumberInput({ state: { draft: "14", value: 14 }, event: { type: "blur" }, config: settled });
      expect(result.commit).toBeUndefined();
      expect(result.isGestureEnd).toBe(true);
    });
  });
});
