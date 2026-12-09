import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getActiveEditorStore } from "@/lib/editor-store";
import {
  CLEAR_PREVIEW_GRACE_MS,
  clearSectionHoverPreview,
  releaseSectionHoverPreview,
  requestSectionHoverPreview,
  SHOW_PREVIEW_DELAY_MS,
  useSectionHoverPreviewStore,
} from "./section-hover-preview-store";

describe("section hover preview", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearSectionHoverPreview();
  });

  afterEach(() => {
    clearSectionHoverPreview();
    vi.useRealTimers();
  });

  function previewedTemplateId(): string | null {
    return useSectionHoverPreviewStore.getState().preview?.templateId ?? null;
  }

  it("never touches the document: no ops, no pending writes, no undo entry", () => {
    const editorStateBefore = getActiveEditorStore().getState();

    requestSectionHoverPreview("hero");
    vi.advanceTimersByTime(SHOW_PREVIEW_DELAY_MS);
    requestSectionHoverPreview("cta");
    releaseSectionHoverPreview();
    vi.advanceTimersByTime(CLEAR_PREVIEW_GRACE_MS);
    requestSectionHoverPreview("footer");
    vi.advanceTimersByTime(SHOW_PREVIEW_DELAY_MS);
    clearSectionHoverPreview();

    /*
      The editor store emitted no new state at all, so doc, pendingOps and
      the undo flags are the very same values they were.
    */
    expect(getActiveEditorStore().getState()).toBe(editorStateBefore);
  });

  it("waits a moment before showing, so a pointer passing over tiles does not flash the ghost", () => {
    requestSectionHoverPreview("hero");
    expect(previewedTemplateId()).toBeNull();

    vi.advanceTimersByTime(SHOW_PREVIEW_DELAY_MS);
    expect(previewedTemplateId()).toBe("hero");
  });

  it("a pointer passing straight through never shows anything", () => {
    requestSectionHoverPreview("hero");
    releaseSectionHoverPreview();
    vi.advanceTimersByTime(SHOW_PREVIEW_DELAY_MS + CLEAR_PREVIEW_GRACE_MS);

    expect(previewedTemplateId()).toBeNull();
  });

  it("moving tile to tile swaps the ghost without it blinking out", () => {
    requestSectionHoverPreview("hero");
    vi.advanceTimersByTime(SHOW_PREVIEW_DELAY_MS);

    releaseSectionHoverPreview();
    requestSectionHoverPreview("cta");
    expect(previewedTemplateId()).toBe("cta");

    vi.advanceTimersByTime(CLEAR_PREVIEW_GRACE_MS);
    expect(previewedTemplateId()).toBe("cta");
  });

  it("leaving the tiles clears the ghost after the grace period", () => {
    requestSectionHoverPreview("hero");
    vi.advanceTimersByTime(SHOW_PREVIEW_DELAY_MS);

    releaseSectionHoverPreview();
    vi.advanceTimersByTime(CLEAR_PREVIEW_GRACE_MS);

    expect(previewedTemplateId()).toBeNull();
  });

  it("drag start or a click clears at once and cancels a pending show", () => {
    requestSectionHoverPreview("hero");
    vi.advanceTimersByTime(SHOW_PREVIEW_DELAY_MS);
    clearSectionHoverPreview();
    expect(previewedTemplateId()).toBeNull();

    requestSectionHoverPreview("cta");
    clearSectionHoverPreview();
    vi.advanceTimersByTime(SHOW_PREVIEW_DELAY_MS);
    expect(previewedTemplateId()).toBeNull();
  });
});
