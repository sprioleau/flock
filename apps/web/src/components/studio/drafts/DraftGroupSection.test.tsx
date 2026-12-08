import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DraftGroupSection } from "./DraftGroupSection";

function getSectionTag(markup: string): string {
  return markup.match(/<section[^>]*>/)?.[0] ?? "";
}

describe("DraftGroupSection", () => {
  it("lays drafts out as a horizontal list inside a labelled group row", () => {
    const markup = renderToStaticMarkup(
      <DraftGroupSection groupId="group-light" name="Light theme" draftCount={2} onFocusGroup={vi.fn()}>
        <article role="listitem">Draft A</article>
        <article role="listitem">Draft B</article>
      </DraftGroupSection>,
    );

    expect(markup).toContain('aria-labelledby="draft-group-group-light-label"');
    expect(markup).toContain('role="list"');
    expect(markup).toContain("flex-row");
    expect(markup).toContain("Draft A");
    expect(markup).toContain("Draft B");
    expect(markup).not.toContain("No drafts in this group yet.");
  });

  it("paints every group as the same neutral gray region with a 1px outline", () => {
    const first = getSectionTag(
      renderToStaticMarkup(
        <DraftGroupSection groupId="group-light" name="Light theme" isRegion onFocusGroup={vi.fn()} />,
      ),
    );
    const second = getSectionTag(
      renderToStaticMarkup(
        <DraftGroupSection groupId="group-dark" name="Dark theme" isRegion onFocusGroup={vi.fn()} />,
      ),
    );
    const classOf = (tag: string) => tag.match(/class="([^"]*)"/)?.[1];

    expect(classOf(first)).toBe(classOf(second));
    expect(first).toContain("bg-neutral-500/");
    expect(first).toContain("inset_0_0_0_calc(1px/var(--canvas-zoom,1))");
    expect(first).not.toContain("oklch");
  });

  it("leaves ungrouped drafts on the bare canvas, untitled when asked", () => {
    const markup = renderToStaticMarkup(
      <DraftGroupSection
        groupId="__ungrouped__"
        name="Ungrouped"
        isRegion={false}
        isTitleVisible={false}
        onFocusGroup={vi.fn()}
      >
        <article role="listitem">Draft A</article>
      </DraftGroupSection>,
    );

    expect(getSectionTag(markup)).not.toContain("bg-[");
    expect(markup).not.toContain("data-draft-group-header");
    expect(getSectionTag(markup)).toContain('aria-label="Ungrouped"');
  });

  it("provides a useful empty-group state without inventing a draft", () => {
    const markup = renderToStaticMarkup(
      <DraftGroupSection
        groupId="group-empty"
        name="Unsorted"
        draftCount={0}
        onFocusGroup={vi.fn()}
        emptyMessage="Add a draft to start exploring this angle."
      />,
    );

    expect(markup).toContain('role="status"');
    expect(markup).toContain("Add a draft to start exploring this angle.");
  });
});
