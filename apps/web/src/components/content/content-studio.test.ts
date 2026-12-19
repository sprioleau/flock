// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { leavePendingImage, takePendingImage } from "./pending-image-insert";
import { toggleAccent } from "./toggle-accent";
import { changeHistory, redoHistory, undoHistory } from "./use-graphic-history";

describe("toggleAccent", () => {
  it("marks the selected words and takes the mark off again", () => {
    const marked = toggleAccent({ text: "Every draft, on one canvas.", start: 16, end: 27 });
    expect(marked).toBe("Every draft, on *one canvas.*");
    expect(toggleAccent({ text: marked, start: 17, end: 20 })).toBe("Every draft, on one canvas.");
  });

  it("marks the last word when nothing is selected", () => {
    expect(toggleAccent({ text: "Fresh today", start: 0, end: 0 })).toBe("Fresh *today*");
  });
});

describe("graphic history", () => {
  const start = { past: [], present: "a", future: [], lastKey: null };

  it("undoes a run of typing as one step and redoes it", () => {
    const typed = changeHistory(changeHistory(start, { next: "ab", key: "headline" }), { next: "abc", key: "headline" });
    expect(undoHistory(typed).present).toBe("a");
    expect(redoHistory(undoHistory(typed)).present).toBe("abc");
  });

  it("keeps separate changes apart", () => {
    const changed = changeHistory(changeHistory(start, { next: "b", key: null }), { next: "c", key: null });
    expect(undoHistory(changed).present).toBe("b");
  });
});

describe("use in email", () => {
  const image = { url: "https://files.test/g.png", name: "Fresh today", alt: "Fresh today." };
  beforeEach(() => window.sessionStorage.clear());

  it("hands the image over once", () => {
    leavePendingImage(image);
    expect(takePendingImage()).toEqual(image);
    expect(takePendingImage()).toBeNull();
  });

  it("forgets an image left long ago", () => {
    leavePendingImage(image, 0);
    expect(takePendingImage(10 * 60 * 1000)).toBeNull();
  });
});
