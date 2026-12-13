import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Id } from "@convex/_generated/dataModel";

vi.mock("convex/react", () => ({
  useConvex: () => ({ mutation: vi.fn() }),
  useQuery: () => undefined,
  useMutation: () => vi.fn(),
}));

vi.mock("@/lib/editor-store", () => ({
  useEditorStore: (selector: (state: { canvasId: null }) => unknown) => selector({ canvasId: null }),
}));

import {
  DraftFrameLabel,
  DraftFrameSelectionRegion,
  EDITOR_FRAME_DESKTOP_WIDTH_PX,
  PREVIEW_FRAME_WIDTH_PX,
} from "./draft-frame-chrome";
import type { DraftListEntry } from "./use-canvas-drafts";

const DRAFT = {
  _id: "draft_1" as Id<"documents">,
  canvasId: "canvas_1" as Id<"canvases">,
  name: "Launch note",
  orderIndex: 0,
  headVersion: 1,
} as DraftListEntry;

function renderLabel(isActive: boolean): string {
  return renderToStaticMarkup(<DraftFrameLabel draft={DRAFT} isActive={isActive} />);
}

function renderLabelWithActions(): string {
  return renderToStaticMarkup(
    <DraftFrameLabel
      draft={DRAFT}
      isActive
      actions={<button type="button">Move draft</button>}
    />,
  );
}

function renderSelectionRegion(isActive: boolean): string {
  return renderToStaticMarkup(
    <DraftFrameSelectionRegion isActive={isActive}>
      <DraftFrameLabel draft={DRAFT} isActive={isActive} />
      <div data-testid="draft-body">Email body</div>
    </DraftFrameSelectionRegion>,
  );
}

describe("draft frame selection chrome", () => {
  it("keeps draft dimensions identical when selection moves between drafts", () => {
    const selectedDraftWidth = EDITOR_FRAME_DESKTOP_WIDTH_PX;
    const previouslySelectedDraftWidth = PREVIEW_FRAME_WIDTH_PX;

    expect(selectedDraftWidth).toBe(previouslySelectedDraftWidth);
  });

  it("outlines only the selected draft, standing off the email edge", () => {
    const selected = renderSelectionRegion(true);

    expect(selected.match(/data-draft-selection-region/g)).toHaveLength(1);
    expect(selected.match(/data-draft-selected="true"/g)).toHaveLength(1);
    expect(selected).toContain("Launch note");
    expect(selected).toContain("Email body");
    expect(selected).toContain("outline-canvas-active-draft");
    expect(selected).toContain("outline-offset-[calc(8px/var(--canvas-zoom,1))]");
    expect(selected).not.toMatch(/(?:border|ring|outline)-primary/);
  });

  it("leaves an unselected draft with no outline or ring at all", () => {
    const unselected = renderSelectionRegion(false);

    expect(unselected).toContain('data-draft-selected="false"');
    expect(unselected).not.toContain("canvas-active-draft");
    expect(unselected).not.toMatch(/\b(?:ring|outline)-/);
  });

  it("does not put subject, preview, or comma-separated audience inputs above a draft", () => {
    const markup = renderLabel(true);

    expect(markup).not.toContain("Subject for Launch note");
    expect(markup).not.toContain("Preview text for Launch note");
    expect(markup).not.toContain("Audience for Launch note");
    expect(markup).not.toContain("Audience emails, comma-separated");
  });

  it("keeps the title inset from the shared selection outline", () => {
    const markup = renderLabel(true);

    expect(markup).toMatch(/^<div class="shrink-0 [^"]*px-2 py-1"/);
    expect(markup).not.toMatch(/class="[^"]*(?:border|outline|ring)-primary[^"]*"/);
  });

  it("draws the title row at screen size on the frame surface", () => {
    const markup = renderLabel(false);

    expect(markup).toContain("bg-background");
    expect(markup).toContain("zoom:calc(1 / var(--canvas-zoom, 1))");
  });

  it("keeps draft actions in the same inset title row without adding selection chrome", () => {
    const markup = renderLabelWithActions();

    expect(markup).toContain("Launch note");
    expect(markup).toContain("Move draft");
    expect(markup).not.toMatch(/class="[^"]*(?:border|outline|ring)-primary[^"]*"/);
  });
});
